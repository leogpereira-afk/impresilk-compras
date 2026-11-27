-- Recupera o conteúdo lógico do JSON em uma transação. Não toca no Storage.
create or replace function public.compras_restaurar_backup(
  p_registros jsonb, p_cfg jsonb, p_sequencias jsonb
) returns jsonb language plpgsql security invoker set search_path=public set lock_timeout='5s' as $$
declare
  linha jsonb; documento jsonb; col text; numero_doc bigint; dono text;
  limites jsonb:=p_sequencias; incluidos integer:=0; preservados integer:=0;
begin
  if jsonb_typeof(p_registros) is distinct from 'array' or jsonb_typeof(p_cfg) is distinct from 'object'
     or jsonb_typeof(p_sequencias) is distinct from 'object' then raise exception 'Formato de backup inválido'; end if;
  -- Mesma ordem da aprovação de preço. Impede renumeração no meio da recuperação.
  lock table public.compras_registros,public.compras_seq,public.compras_seq_idx in share row exclusive mode;
  for linha in select value from jsonb_array_elements(p_registros) loop
    col:=linha->>'_col';
    if col is null or nullif(linha->>'id','') is null then raise exception 'Registro sem coleção ou identificação'; end if;
    documento:=linha - '_col';
    insert into public.compras_registros(colecao,id,registro,apagado)
      values(col,linha->>'id',documento,coalesce(documento->>'apagadoEm','')<>'')
      on conflict (colecao,id) do nothing;
    if found then incluidos:=incluidos+1;
    else
      preservados:=preservados+1;
      select registro into strict documento from public.compras_registros where colecao=col and id=linha->>'id';
    end if;
    if col in ('sc','cot','oc') and documento->>'numero' is not null then
      numero_doc:=(documento->>'numero')::bigint;
      if numero_doc <= 0 then raise exception 'Número de documento inválido'; end if;
      if exists(select from public.compras_registros where colecao=col and id<>documento->>'id' and registro->>'numero'=numero_doc::text)
        then raise exception 'Número de documento já pertence a outro registro'; end if;
      insert into public.compras_seq_idx(colecao,numero,reg_id) values(col,numero_doc,documento->>'id')
        on conflict (colecao,numero) do nothing;
      select reg_id into strict dono from public.compras_seq_idx where colecao=col and numero=numero_doc;
      if dono<>documento->>'id' then raise exception 'Número reservado a outro registro'; end if;
      limites:=limites || jsonb_build_object(col,greatest(numero_doc,coalesce((limites->>col)::bigint,0)));
    end if;
  end loop;
  for col in select jsonb_object_keys(limites) loop
    if col not in ('sc','cot','oc') or (limites->>col)::bigint<0 then raise exception 'Numeração inválida'; end if;
    select greatest((limites->>col)::bigint,
      coalesce((select max(numero) from public.compras_seq_idx where colecao=col),0),
      coalesce((select max((registro->>'numero')::bigint) from public.compras_registros where colecao=col and registro->>'numero' ~ '^[0-9]{1,16}$'),0)) into numero_doc;
    insert into public.compras_seq(colecao,n) values(col,numero_doc)
      on conflict(colecao) do update set n=greatest(public.compras_seq.n,excluded.n);
  end loop;
  -- Na base limpa os parâmetros públicos voltam. Onde já há valores o cadastro
  -- atual prevalece (inclusive usuários e chaves privadas existentes).
  if p_cfg<>'{}'::jsonb then
    insert into public.compras_cfg(id,config) values(true,p_cfg)
      on conflict(id) do update set config=excluded.config || coalesce(public.compras_cfg.config,'{}'::jsonb),
        atualizado_em=now() where (excluded.config || coalesce(public.compras_cfg.config,'{}'::jsonb))
          is distinct from public.compras_cfg.config;
  end if;
  return jsonb_build_object('restaurados',incluidos,'preservados',preservados);
end;
$$;
revoke all on function public.compras_restaurar_backup(jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.compras_restaurar_backup(jsonb,jsonb,jsonb) to service_role;
