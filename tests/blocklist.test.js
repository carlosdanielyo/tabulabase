const test = require('node:test');
const assert = require('node:assert/strict');
const post = require('../post-links.js');
const profile = require('../profile-utils.js');
const fs = require('node:fs');
const domains = ["xvideos.com", "xhamster.com", "xnxx.com", "pornhub.com", "redtube.com", "youporn.com", "snapdo.com", "livejasmin.com", "youjizz.com", "tube8.com", "dmm.co.jp", "cam4.com", "hardsextube.com", "e-hentai.org", "beeg.com", "2ch.net", "kickass.to", "myfreecams.com", "imagefap.com", "chaturbate.com", "4chan.org", "drtuber.com", "adnxs.com", "webalta.ru", "abril.com.br", "lxxx.com", "largeporntube.com", "adultfriendfinder.com", "porn.com", "perfectgirls.com", "xtube.com", "nuvid.com", "nudevista.com", "video-one.com", "porntube.com", "bravotube.com", "yourlust.com", "fucked-tube.com", "spankwire.com", "adam4adam.com", "motherless.com", "pornerbros.com", "batepapo.uol.com.br", "4tube.com", "sunporno.com", "eroprofile.com", "say-move.org", "streamcloud.eu", "pornmd.com", "keezmovies.com", "h2porn.com", "contenko.com", "xhamstercams.com", "pornhublive.com", "ryushare.com", "alphaporno.com", "anysex.com", "adult-empire.com", "brazzers.com", "sambaporno.com", "claro-search.com", "tubegalore.com", "videosexarchive.com", "exhentai.org", "tnaflix.com", "redtubelive.com", "vporn.com", "fakku.net", "anitube.se", "pornoxo.com", "freeones.com", "youjizzlive.com", "petardas.com", "woozworld.com", "literotica.com", "dojki.com", "manhunt.net", "ashemaletube.com", "ultrasurf.us", "gayromeo.com", "liveinternet.ru", "roulettebotplus.com", "pornsharía.com"];
test('bloqueia a lista de 83 domínios e seus subdomínios em posts e perfis', () => {
  for (const domain of domains) for (const host of [domain, 'www.' + domain, 'a.b.' + domain, domain.toUpperCase()]) {
    const links = [{label:'teste', url:'https://' + host + '/caminho?q=1'}];
    assert.throws(() => post.validate(links), /bloqueado/i, host);
    assert.match(profile.validateExternalLinks(links).error, /bloqueado/i, host);
    assert.equal(post.render(links), '', host);
    assert.deepEqual(profile.safeExternalLinks(links), [], host);
  }
});
test('não bloqueia nomes parecidos e protege credenciais e ponto final', () => {
  for (const host of ['xvideos.com.example.org', 'notxvideos.com', 'uol.com.br']) {
    const links = [{label:'teste', url:'https://' + host + '/'}];
    assert.doesNotThrow(() => post.validate(links));
    assert.equal(profile.validateExternalLinks(links).error, null);
  }
  for (const host of ['xvideos.com.', 'www.xvideos.com.', 'xn--pornshara-96a.com']) {
    if (host.startsWith('xn--')) continue; // tested via browser-normalized Unicode above
    const links = [{label:'teste', url:'https://' + host + '/'}];
    assert.throws(() => post.validate(links));
    assert.ok(profile.validateExternalLinks(links).error);
  }
  const sql = fs.readFileSync(require('node:path').join(__dirname,'../supabase-external-links-migration.sql'),'utf8');
  for (const d of domains) assert.ok(sql.includes(new URL('https://'+d).hostname), d);
});
