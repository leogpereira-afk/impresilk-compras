/* Entrada com Google para os outros sistemas da casa.
 *
 * Copie este arquivo para o repositório do sistema. Ele não conhece React.
 * O Painel já planta o crachá no localStorage da origem
 * https://leogpereira-afk.github.io . Quem abre o Painel primeiro e entra
 * (senha ou Google) chega no outro sistema sem nova senha, se a chave abaixo
 * for a que esse sistema já lê.
 *
 * Este trecho serve para quando a pessoa abre ESSE sistema primeiro: tenta
 * o Google em silêncio e, se o servidor devolver o crachá daquele sistema,
 * grava na chave. A senha continua na tela de lá.
 *
 * Contrato (POST, JSON, sem segredo):
 *   https://heveemylixartyijxewh.supabase.co/functions/v1/acesso-entrar
 *   { action: "configGoogle" } → { clientId }
 *   { action: "entrarGoogle", idToken } → { ok, crachas: { SISTEMA: { token } }, erro, motivo }
 *   motivo "pendente" | "nao_vinculada" | "desativada" | "revogada" → não gravar crachá
 *
 * Sair explícito: localStorage impresilk_google_sem_auto = "1" e, se o script
 * do Google estiver na página, google.accounts.id.disableAutoSelect().
 * Entrar de novo pelo botão apaga a chave.
 *
 * Origem JavaScript já autorizada: https://leogpereira-afk.github.io
 * (e localhost:5173 / 127.0.0.1:5173 para desenvolver).
 */
(function (global) {
  var URL_ENTRADA = "https://heveemylixartyijxewh.supabase.co/functions/v1/acesso-entrar";
  var CHAVE_SEM_AUTO = "impresilk_google_sem_auto";
  var SCRIPT = "https://accounts.google.com/gsi/client?hl=pt-BR";

  function post(corpo) {
    return fetch(URL_ENTRADA, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (b) {
        return { ok: r.ok, status: r.status, body: b };
      });
    });
  }

  function clientId() {
    return post({ action: "configGoogle" }).then(function (r) {
      var id = r.body && r.body.clientId;
      return typeof id === "string" ? id : "";
    }).catch(function () { return ""; });
  }

  function script() {
    if (global.google && global.google.accounts && global.google.accounts.id) {
      return Promise.resolve(global.google.accounts.id);
    }
    return new Promise(function (resolve, reject) {
      var tag = document.createElement("script");
      tag.src = SCRIPT;
      tag.async = true;
      tag.onload = function () {
        if (global.google && global.google.accounts) resolve(global.google.accounts.id);
        else reject(new Error("sem google"));
      };
      tag.onerror = function () { reject(new Error("script")); };
      document.head.appendChild(tag);
    });
  }

  function semAuto() {
    try { return localStorage.getItem(CHAVE_SEM_AUTO) === "1"; } catch (e) { return false; }
  }

  /** credential do Google, ou null se o silêncio não deu. */
  function silencio(id) {
    return script().then(function (gis) {
      return new Promise(function (resolve) {
        var terminou = false;
        var fim = function (valor) { if (!terminou) { terminou = true; clearTimeout(timer); resolve(valor); } };
        var timer = setTimeout(function () { fim(null); }, 8000);
        try {
          gis.initialize({
            client_id: id,
            callback: function (resp) { fim(resp && resp.credential || null); },
            auto_select: true,
            cancel_on_tap_outside: false,
            itp_support: true,
            use_fedcm_for_prompt: true,
          });
          gis.prompt(function (n) {
            var caiu = (n.isNotDisplayed && n.isNotDisplayed()) || (n.isSkippedMoment && n.isSkippedMoment());
            var dispensou = n.isDismissedMoment && n.isDismissedMoment() && n.getDismissedReason && n.getDismissedReason() !== "credential_returned";
            if (caiu || dispensou) { try { gis.cancel(); } catch (e) {} fim(null); }
          });
        } catch (e) { fim(null); }
      });
    }).catch(function () { return null; });
  }

  /**
   * Se não houver crachá e a pessoa não tiver saído de propósito, tenta o Google.
   * Grava só o token do sistema pedido. Devolve { token, motivo, erro }.
   */
  function entrarSistema(sistema, chave) {
    try { if (localStorage.getItem(chave)) return Promise.resolve({ token: localStorage.getItem(chave) }); }
    catch (e) { /* segue para o Google */ }
    if (semAuto()) return Promise.resolve({ motivo: "sem-auto" });
    return clientId().then(function (id) {
      if (!id) return { motivo: "sem-client-id" };
      return silencio(id).then(function (credential) {
        if (!credential) return { motivo: "silencio" };
        return post({ action: "entrarGoogle", idToken: credential }).then(function (r) {
          var token = r.body && r.body.crachas && r.body.crachas[sistema] && r.body.crachas[sistema].token;
          if (r.ok && token) {
            try { localStorage.removeItem(CHAVE_SEM_AUTO); localStorage.setItem(chave, token); } catch (e) {}
            return { token: token };
          }
          return { motivo: (r.body && r.body.motivo) || "recusado", erro: r.body && r.body.erro };
        });
      });
    });
  }

  function aoSair() {
    try { localStorage.setItem(CHAVE_SEM_AUTO, "1"); } catch (e) {}
    try { global.google.accounts.id.disableAutoSelect(); } catch (e) {}
  }

  global.EntradaGoogle = { entrarSistema: entrarSistema, aoSair: aoSair, clientId: clientId };
})(typeof window !== "undefined" ? window : globalThis);
