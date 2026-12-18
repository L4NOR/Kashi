// Kashi — lecteur intégrable de Genius, chargé par ton navigateur dans un cadre isolé.
// Le script officiel genius.com/songs/ID/embed.js écrit les paroles dans cette page ;
// on renvoie leur HTML à la page des paroles, qui n'en garde que le texte.
(function () {
  var id = new URLSearchParams(location.search).get('id') || '';
  function send(html) {
    parent.postMessage({ type: 'kashi:embed', id: id, html: html }, '*');
  }
  if (!/^\d{1,12}$/.test(id)) {
    send(null);
    return;
  }
  document.write('<div id="rg_embed_link_' + id + '" class="rg_embed_link" data-song-id="' + id + '"></div>');
  document.write('<script src="https://genius.com/songs/' + id + '/embed.js"><\/script>');
  window.addEventListener('load', function () {
    var body = document.querySelector('.rg_embed_body');
    send(body ? body.innerHTML : null);
  });
})();
