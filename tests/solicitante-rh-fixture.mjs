// Simula apenas as projeções consultadas. Um acesso à ficha integral falha.
import assert from 'node:assert/strict';
export const fichaTeste = { apelido:'u1', idPessoa:'000001', nome:'Pessoa de teste' };
export const produtoTeste = { id:'mat-a', nome:'Material A', unidade:'un', especificacao:'Linha A\nLinha B' };

export function conectarCadastros(h, pessoas=[fichaTeste], materiais=[produtoTeste]) {
  const consultas = [], erros = new Set();
  h.ctx.db.from = tabela => {
    assert(['registros','compras_registros'].includes(tabela));
    const rh = tabela === 'registros', filtros = [];
    consultas.push({tabela,filtros});
    function filtrar() {
      return (rh ? pessoas : materiais).filter(row => filtros.every(([key,value]) => {
        if (key === 'colecao') return value === (rh ? 'colaboradores' : 'mat');
        if (key === 'apagado') return !!row.apagado === value;
        const campo = key.replace('registro->>','');
        return Array.isArray(value) ? value.includes(row[campo]) : value === row[campo];
      })).map(row => rh ? {idPessoa:row.idPessoa,nome:row.nome,bloqueio:row.bloqueio,desligamento:row.desligamento,status:row.status}
        : {id:row.id,nome:row.nome,unidade:row.unidade,especificacao:row.especificacao,ativo:row.ativo});
    }
    const consulta = {
      select(cols) {
        assert.equal(cols,rh ? 'nome:registro->>nome,idPessoa:registro->>idPessoa,bloqueio:registro->idPessoaBloqueado,desligamento:registro->>dataDesligamento,status:registro->>statusId' : 'id,nome:registro->>nome,unidade:registro->>unidade,especificacao:registro->>especificacao,ativo:registro->ativo');
        return consulta;
      },
      eq(key,value) { filtros.push([key,value]); return consulta; },
      limit(n) {
        assert(rh); assert.equal(n,2);
        return erros.has(tabela) ? {error:new Error('indisponível')} : {data:filtrar().slice(0,n)};
      },
      in(key,values) {
        assert(!rh); filtros.push([key,Array.from(values)]);
        return erros.has(tabela) ? {error:new Error('indisponível')} : {data:filtrar()};
      }
    };
    return consulta;
  };
  return {consultas,erros};
}
