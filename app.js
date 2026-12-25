/* Tabula — aplicação cliente. A segurança real é aplicada pelas políticas RLS no Supabase. */
(() => {
  const cfg = window.TABULA_CONFIG || {};
  const configured = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_URL.includes("COLE_") && !cfg.SUPABASE_ANON_KEY.includes("COLE_");
  const supabase = configured && window.supabase
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

  const $ = (id) => document.getElementById(id);
  const state = { user: null, profile: null, posts: [], view: "feed", sort: "newest", authMode: "login" };
  const els = {
    feed:$("feed"), empty:$("emptyState"), count:$("postCount"), title:$("feedTitle"),
    authModal:$("authModal"), postModal:$("postModal"), authForm:$("authForm"),
    authError:$("authError"), postError:$("postError"), search:$("searchInput")
  };

  const escapeHtml = (value="") => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const initials = (s="U") => s.trim().slice(0,1).toUpperCase();
  const dateLabel = (value) => {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("pt-BR",{day:"2-digit",month:"short",year:"numeric"}).format(d);
  };
  const toast = (message) => {
    const node=$("toast"); node.textContent=message; node.classList.remove("hidden");
    clearTimeout(toast.timer); toast.timer=setTimeout(()=>node.classList.add("hidden"),3200);
  };
  const openModal = id => $(id).classList.remove("hidden");
  const closeModal = id => $(id).classList.add("hidden");
  const requireConfig = () => {
    if (!supabase) {
      toast("Configure a URL e a chave do Supabase no arquivo config.js.");
      return false;
    }
    return true;
  };

  function setAuthUI() {
    $("loginOpen").classList.toggle("hidden",!!state.user);
    $("signupOpen").classList.toggle("hidden",!!state.user);
    $("userMenu").classList.toggle("hidden",!state.user);
    if (state.user) {
      $("userMenu").textContent=initials(state.profile?.username || state.user.email);
      $("userMenu").title="Perfil / sair";
    }
  }

  function setAuthMode(mode) {
    state.authMode=mode;
    document.querySelectorAll("[data-auth-tab]").forEach(b=>b.classList.toggle("active",b.dataset.authTab===mode));
    $("authTitle").textContent=mode==="login"?"Entre no ritmo.":"Faça parte da comunidade.";
    $("authSubtitle").textContent=mode==="login"?"Acesse sua conta para compartilhar tablaturas.":"Crie seu perfil e comece a compartilhar música.";
    $("displayNameWrap").classList.toggle("hidden",mode!=="signup");
    $("authSubmit").innerHTML=mode==="login"?'Entrar na conta <span>↗</span>':'Criar minha conta <span>↗</span>';
    $("authPassword").autocomplete=mode==="login"?"current-password":"new-password";
    els.authError.textContent="";
  }

  function renderPosts() {
    const term=els.search.value.trim().toLocaleLowerCase("pt-BR");
    let posts=[...state.posts];
    if(state.view==="mine") posts=posts.filter(p=>p.user_id===state.user?.id);
    if(term) posts=posts.filter(p=>[p.title,p.artist,p.description,p.username].some(v=>(v||"").toLocaleLowerCase("pt-BR").includes(term)));
    posts.sort((a,b)=>state.sort==="oldest"?new Date(a.created_at)-new Date(b.created_at):new Date(b.created_at)-new Date(a.created_at));
    els.count.textContent=`${posts.length} ${posts.length===1?"tablatura":"tablaturas"}`;
    els.title.textContent=state.view==="mine"?"Minhas tablaturas":"Explore tablaturas";
    els.feed.innerHTML=posts.map(p=>{
      const mine=state.user?.id===p.user_id;
      const tab=escapeHtml((p.tab||"").slice(0,850));
      return `<article class="post-card">
        <div class="post-top"><div class="post-avatar">${escapeHtml(initials(p.username||"U"))}</div><div><div class="post-author">@${escapeHtml(p.username||"músico")}</div><div class="post-date">${dateLabel(p.created_at)}</div></div>${mine?'<span class="post-menu" title="Sua publicação">✦</span>':""}</div>
        <h3 class="post-title">${escapeHtml(p.title)}</h3><div class="post-artist">${escapeHtml(p.artist)}</div>
        ${p.description?`<p class="post-description">${escapeHtml(p.description)}</p>`:""}
        <pre class="tab-preview">${tab}</pre>
        <div class="post-bottom"><span>♫ Tablatura</span><div class="post-actions"><button class="text-action" data-expand="${p.id}">Ver completa ↗</button>${mine?`<button class="text-action delete" data-delete="${p.id}">Excluir</button>`:""}</div></div>
      </article>`;
    }).join("");
    els.empty.classList.toggle("hidden",posts.length!==0);
    els.feed.classList.toggle("hidden",posts.length===0);
    if(!posts.length) els.feed.innerHTML="";
  }

  async function loadPosts() {
    if(!supabase) {
      state.posts=[];
      els.feed.innerHTML='<div class="empty-state"><div class="empty-symbol">♫</div><h3>Seu palco está quase pronto</h3><p>Adicione as credenciais do Supabase em <b>config.js</b> e execute o SQL incluído no projeto.</p></div>';
      els.count.textContent="Aguardando configuração";
      return;
    }
    const {data,error}=await supabase.from("posts").select("id,user_id,title,artist,description,tab,created_at,profiles(username)").order("created_at",{ascending:false}).limit(100);
    if(error) {
      console.error(error);
      els.feed.innerHTML='<div class="empty-state"><h3>Não foi possível carregar o feed</h3><p>Confira se executou supabase-schema.sql no painel do Supabase.</p></div>';
      els.count.textContent="Erro ao carregar";
      return;
    }
    state.posts=(data||[]).map(p=>({...p,username:p.profiles?.username||"músico"}));
    renderPosts();
  }

  async function loadProfile() {
    if(!supabase||!state.user) {state.profile=null;return;}
    const {data}=await supabase.from("profiles").select("username,display_name").eq("id",state.user.id).maybeSingle();
    state.profile=data;
  }

  async function refreshSession() {
    if(!supabase) {setAuthUI();return;}
    const {data}=await supabase.auth.getSession();
    state.user=data.session?.user||null;
    await loadProfile(); setAuthUI();
  }

  async function signUp(username,password,displayName) {
    const clean=username.trim().toLowerCase();
    if(!/^[a-z0-9_]{3,24}$/.test(clean)) throw new Error("Use de 3 a 24 caracteres: letras sem acento, números ou _.");
    // Supabase Auth exige e-mail. Usamos um identificador interno derivado do username.
    // Para recuperação de senha por e-mail, adicione um campo de e-mail e adapte este fluxo.
    const email=`${clean}@tabula-login.com`;
    const {data,error}=await supabase.auth.signUp({email,password,options:{data:{username:clean,display_name:displayName.trim()||clean}}});
    if(error) throw error;
    if(data.user && !data.session) throw new Error("A confirmação de e-mail está ativada. Desative-a em Authentication > Providers > Email para usar cadastro somente com usuário e senha.");
    if(data.user) {
      const {error:profileError}=await supabase.from("profiles").upsert({id:data.user.id,username:clean,display_name:displayName.trim()||clean});
      if(profileError) throw profileError;
    }
    return data;
  }

  async function signIn(username,password) {
    const clean=username.trim().toLowerCase();
    if(!/^[a-z0-9_]{3,24}$/.test(clean)) throw new Error("Digite um nome de usuário válido.");
    const {data,error}=await supabase.auth.signInWithPassword({email:`${clean}@tabula-login.com`,password});
    if(error) throw new Error("Usuário ou senha incorretos.");
    return data;
  }

  async function submitAuth(event) {
    event.preventDefault(); if(!requireConfig()) return;
    const button=$("authSubmit"); button.disabled=true; button.textContent="Aguarde...";
    els.authError.textContent="";
    try {
      const username=$("authUsername").value;
      const password=$("authPassword").value;
      if(state.authMode==="signup") await signUp(username,password,$("displayName").value);
      else await signIn(username,password);
      await refreshSession(); closeModal("authModal"); $("authForm").reset(); toast("Você entrou! Bom ter você por aqui.");
      await loadPosts();
    } catch(e) {els.authError.textContent=e.message||"Não foi possível autenticar.";}
    finally {button.disabled=false;setAuthMode(state.authMode);}
  }

  async function submitPost(event) {
    event.preventDefault(); if(!requireConfig()) return;
    if(!state.user){closeModal("postModal");setAuthMode("login");openModal("authModal");toast("Entre na sua conta para publicar.");return;}
    const button=$("postSubmit"); button.disabled=true; button.textContent="Publicando...";
    els.postError.textContent="";
    const payload={user_id:state.user.id,title:$("songTitle").value.trim(),artist:$("artist").value.trim(),description:$("description").value.trim(),tab:$("tablature").value};
    try {
      const {error}=await supabase.from("posts").insert(payload);
      if(error) throw error;
      $("postForm").reset();$("charCount").textContent="0 / 20.000";closeModal("postModal");state.view="feed";updateNav();await loadPosts();toast("Tablatura publicada com sucesso!");
    } catch(e) {els.postError.textContent=e.message||"Erro ao publicar.";}
    finally {button.disabled=false;button.innerHTML='Publicar tablatura <span>↗</span>';}
  }

  async function deletePost(id) {
    if(!confirm("Excluir esta tablatura permanentemente?")) return;
    const {error}=await supabase.from("posts").delete().eq("id",id);
    if(error){toast("Não foi possível excluir a publicação.");return;}
    await loadPosts();toast("Publicação excluída.");
  }

  function updateNav() {
    document.querySelectorAll("[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===state.view));
    renderPosts();
  }

  // Eventos
  $("loginOpen").addEventListener("click",()=>{setAuthMode("login");openModal("authModal");});
  $("signupOpen").addEventListener("click",()=>{setAuthMode("signup");openModal("authModal");});
  $("publishHero").addEventListener("click",()=>{if(!state.user){setAuthMode("login");openModal("authModal");toast("Entre para compartilhar sua tablatura.");}else openModal("postModal");});
  $("emptyPublish").addEventListener("click",()=>$("publishHero").click());
  $("userMenu").addEventListener("click",async()=>{if(confirm("Deseja sair da sua conta?")){await supabase.auth.signOut();state.user=null;state.profile=null;setAuthUI();state.view="feed";updateNav();toast("Você saiu da conta.");}});
  document.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>closeModal(b.dataset.close)));
  document.querySelectorAll(".modal-backdrop").forEach(b=>b.addEventListener("click",e=>{if(e.target===b)b.classList.add("hidden");}));
  document.querySelectorAll("[data-auth-tab]").forEach(b=>b.addEventListener("click",()=>setAuthMode(b.dataset.authTab)));
  els.authForm.addEventListener("submit",submitAuth);
  $("postForm").addEventListener("submit",submitPost);
  $("tablature").addEventListener("input",e=>$("charCount").textContent=`${e.target.value.length.toLocaleString("pt-BR")} / 20.000`);
  els.search.addEventListener("input",renderPosts);
  $("sortButton").addEventListener("click",()=>{state.sort=state.sort==="newest"?"oldest":"newest";$("sortButton").textContent=state.sort==="newest"?"Mais recentes⌄":"Mais antigas⌄";renderPosts();});
  document.querySelectorAll("[data-view]").forEach(b=>b.addEventListener("click",()=>{
    if(b.dataset.view==="mine"&&!state.user){setAuthMode("login");openModal("authModal");toast("Entre para ver suas tablaturas.");return;}
    state.view=b.dataset.view;updateNav();
  }));
  els.feed.addEventListener("click",async e=>{
    const del=e.target.closest("[data-delete]");
    if(del){await deletePost(del.dataset.delete);return;}
    const expand=e.target.closest("[data-expand]");
    if(expand){const post=state.posts.find(p=>p.id===expand.dataset.expand);if(!post)return;
      const win=window.open("","_blank"); if(!win){toast("Permita pop-ups para abrir a tablatura.");return;}
      win.document.write(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${escapeHtml(post.title)}</title><style>body{background:#111116;color:#eee;font:16px Arial;padding:35px;max-width:900px;margin:auto}h1{color:#c4adff}p{color:#aaa}pre{white-space:pre;overflow:auto;background:#1d1b25;padding:22px;border-radius:12px;color:#d6c5ff;font:14px/1.7 monospace}</style><h1>${escapeHtml(post.title)}</h1><p>${escapeHtml(post.artist)} · por @${escapeHtml(post.username)}</p><p>${escapeHtml(post.description||"")}</p><pre>${escapeHtml(post.tab)}</pre></html>`);
      win.document.close();
    }
  });

  $("year").textContent=new Date().getFullYear();
  setAuthMode("login");setAuthUI();
  if(supabase){
    supabase.auth.onAuthStateChange(async(_event,session)=>{
      state.user=session?.user||null;
      await loadProfile();setAuthUI();
      if(state.user) loadPosts();
    });
    refreshSession().then(loadPosts);
  } else loadPosts();
})();