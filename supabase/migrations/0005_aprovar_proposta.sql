-- A cotação, a ordem, a numeração e os vínculos das solicitações são uma só decisão.
create or replace function public.compras_aprovar_proposta(
  p_contexto_hash text, p_cot jsonb, p_oc jsonb, p_scs jsonb
) returns jsonb language plpgsql security invoker set search_path = public set lock_timeout = '5s' as $$
declare n bigint; ordem jsonb; sc jsonb;
begin
  if p_cot->>'situacao' is distinct from 'aprovada' or p_oc->>'situacao' is distinct from 'rascunho'
     or p_cot->>'id' is null or p_oc->>'id' is distinct from ('cot-' || (p_cot->>'id'))
     or p_cot->>'ocId' is distinct from p_oc->>'id' or p_oc->>'cotacaoId' is distinct from p_cot->>'id'
     or jsonb_typeof(p_scs) is distinct from 'array' then raise exception 'Decisão inválida'; end if;
  lock table public.compras_registros in share row exclusive mode;
  if (public.compras_ler_contexto()->>'hash') is distinct from p_contexto_hash then return null; end if;
  update public.compras_registros set registro=p_cot, atualizado_em=now()
    where colecao='cot' and id=p_cot->>'id' and not apagado and registro->>'situacao'='aberta';
  if not found then raise exception 'Cotação encerrada ou indisponível'; end if;
  n := public.compras_proximo_numero('oc');
  ordem := p_oc || jsonb_build_object('numero',n,'codigo','OC-' || lpad(n::text,greatest(4,length(n::text)),'0'));
  insert into public.compras_registros(colecao,id,registro) values('oc',ordem->>'id',ordem);
  insert into public.compras_seq_idx(colecao,numero,reg_id) values('oc',n,ordem->>'id');
  for sc in select value from jsonb_array_elements(p_scs) loop
    update public.compras_registros set registro=sc, atualizado_em=now()
      where colecao='sc' and id=sc->>'id' and not apagado;
    if not found then raise exception 'Solicitação indisponível'; end if;
  end loop;
  return ordem;
end;
$$;
revoke all on function public.compras_aprovar_proposta(text,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.compras_aprovar_proposta(text,jsonb,jsonb,jsonb) to service_role;
