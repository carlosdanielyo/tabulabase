const test = require('node:test');
const assert = require('node:assert/strict');
const comments = require('../comments.js');
const moderation = require('../comment-moderation.js');

const valid = text => moderation.check(text);

function makeClient({counts = [], inserted = null, insertError = null, rpcError = null, profiles = [], profileError = null, rows = [], commentError = null} = {}) {
  const calls = { rpc: [], inserts: [], selects: [], profileIds: [] };
  const client = {
    calls,
    rpc: async (name, args) => { calls.rpc.push({name,args}); return {data: rpcError ? null : args.requested_post_ids.map(id => counts.find(row => row.post_id === id) || {post_id:id,comment_count:0}), error:rpcError}; },
    from: table => ({
      insert: payload => { calls.inserts.push({table,payload}); return {select:columns => { calls.selects.push({table,columns,kind:'insert'}); return {single:async () => ({data:inserted || {id:'comment-1',post_id:payload.post_id,user_id:payload.user_id,parent_id:payload.parent_id,body:payload.body,created_at:'2026-01-01T00:00:00Z'},error:insertError})}; }}; },
      select: columns => {
        calls.selects.push({table,columns,kind:'read'});
        const query = { eq(){return this}, order(){return this}, range(){return this}, in(column, ids){calls.profileIds.push({table,column,ids});return this},
          then(resolve,reject){const result=table==='profiles'?{data:profiles,error:profileError}:{data:rows,error:commentError};return Promise.resolve(result).then(resolve,reject)} };
        return query;
      }
    })
  };
  return client;
}


test('comment trees sort chronologically and preserve arbitrary-depth replies', () => {
  const rows = [
    {id:'c3',parent_id:'c2',created_at:'2026-01-03'},
    {id:'c1',parent_id:null,created_at:'2026-01-01'},
    {id:'c2',parent_id:'c1',created_at:'2026-01-02'},
    {id:'c4',parent_id:'c3',created_at:'2026-01-04'}
  ];
  const tree = comments.buildCommentTree(rows);
  assert.deepEqual(tree.map(node => node.comment.id), ['c1']);
  assert.equal(tree[0].children[0].children[0].children[0].comment.id, 'c4');
});

test('an orphaned parent is not silently discarded from a page', () => {
  const tree = comments.buildCommentTree([{id:'child',parent_id:'not-loaded',created_at:'2026-01-01'}]);
  assert.deepEqual(tree.map(node => node.comment.id), ['child']);
});

test('rendering helper escapes markup instead of treating text as HTML', () => {
  assert.equal(comments.escapeHTML('<img src=x onerror="x"> &'), '&lt;img src=x onerror=&quot;x&quot;&gt; &amp;');
});

test('moderation rejects empty, oversized and prohibited text before publishing', async () => {
  assert.equal(comments.isCommentAllowed('   ', valid), false);
  assert.equal(comments.isCommentAllowed('a'.repeat(1001), valid), false);
  assert.equal(comments.isCommentAllowed('vai tomar no cu', valid), false);
  const client = makeClient();
  const result = await comments.publishComment({client,postId:'post-1',userId:'user-1',body:'vai tomar no cu',moderation:valid});
  assert.deepEqual(result, {ok:false,reason:'moderation'});
  assert.equal(client.calls.inserts.length, 0);
});

test('approved comments use server response and preserve nested parent id', async () => {
  const client = makeClient({inserted:{id:'server-id',post_id:'post-1',user_id:'user-1',parent_id:'parent-2',body:'Boa ideia!',created_at:'2026-02-01T00:00:00Z'}});
  const result = await comments.publishComment({client,postId:'post-1',userId:'user-1',parentId:'parent-2',body:'Boa ideia!',moderation:valid});
  assert.equal(result.ok, true);
  assert.equal(result.comment.id, 'server-id');
  assert.equal(client.calls.inserts[0].payload.parent_id, 'parent-2');
  assert.equal(client.calls.inserts[0].table, 'post_comments');
});

test('unauthenticated or stale requests never become visible success', async () => {
  const client = makeClient();
  assert.deepEqual(await comments.publishComment({client,postId:'post-1',userId:null,body:'Olá',moderation:valid}), {ok:false,reason:'auth'});
  const stale = await comments.publishComment({client,postId:'post-1',userId:'user-1',body:'Olá',moderation:valid,isCurrent:()=>false});
  assert.equal(stale.ok, false); assert.equal(stale.reason, 'stale');
  assert.equal(client.calls.inserts.length, 1);
});

test('server failures are reported and do not masquerade as success', async () => {
  const client = makeClient({insertError:new Error('offline')});
  const result = await comments.publishComment({client,postId:'post-1',userId:'user-1',body:'Olá',moderation:valid});
  assert.equal(result.ok, false); assert.equal(result.reason, 'server');
});

test('comment counts load in contract-sized batches and are deduplicated', async () => {
  const client = makeClient(); const changed = [];
  const controller = comments.createController({client,onCountChange:(id,count)=>changed.push([id,count])});
  const ids = Array.from({length:205},(_,i)=>`post-${i}`);
  await controller.loadCounts(ids);
  assert.deepEqual(client.calls.rpc.map(call=>call.args.requested_post_ids.length), [100,100,5]);
  assert.ok(client.calls.rpc.every(call=>call.name==='tabula_comment_counts'));
  assert.equal(controller.countFor('post-204'), 0);
  await controller.loadCounts(ids);
  assert.equal(client.calls.rpc.length, 3);
  assert.equal(changed.length, 205);
});

test('count query failures remain visibly unknown instead of displaying a fake zero', async () => {
  const client = makeClient({rpcError:new Error('missing function')});
  const controller = comments.createController({client});
  await controller.loadCounts(['post-1']);
  assert.equal(controller.countFor('post-1'), null);
});


test('inserção não tenta embed profiles; autor é consultado separadamente em uma só busca', async () => {
  const client = makeClient({
    inserted:{id:'server-row',post_id:'post-1',user_id:'user-1',parent_id:null,body:'Oi',created_at:'2026-02-01T00:00:00Z'},
    profiles:[{id:'user-1',username:'carlos',avatar_path:'avatars/c.png'}]
  });
  const result = await comments.publishComment({client,postId:'post-1',userId:'user-1',body:'Oi',moderation:valid});
  assert.equal(result.ok,true);
  assert.equal(result.comment.profiles.username,'carlos');
  assert.equal(client.calls.selects.find(c=>c.kind==='insert').columns,'id,post_id,user_id,parent_id,body,created_at');
  assert.deepEqual(client.calls.profileIds,[{table:'profiles',column:'id',ids:['user-1']}]);
});

test('falha ou perfil indisponível vira fallback e não invalida insert confirmado', async () => {
  const client=makeClient({profileError:new Error('RLS'),inserted:{id:'s',post_id:'p',user_id:'u',parent_id:null,body:'Oi',created_at:'2026-01-01'}});
  const originalWarn=console.warn; console.warn=()=>{};
  try {
    const result=await comments.publishComment({client,postId:'p',userId:'u',body:'Oi',moderation:valid});
    assert.equal(result.ok,true); assert.equal(result.comment.profiles,null);
  } finally { console.warn=originalWarn; }
});

test('perfis de uma página são consultados em lote sem N+1 e IDs duplicados são removidos', async () => {
  const client=makeClient({profiles:[{id:'u1',username:'ana'},{id:'u2',username:'bia'}]});
  const result=await comments.fetchProfiles(client,[{user_id:'u1'},{user_id:'u2'},{user_id:'u1'}]);
  assert.deepEqual([...result.keys()],['u1','u2']);
  assert.equal(client.calls.profileIds.length,1);
  assert.deepEqual(client.calls.profileIds[0].ids,['u1','u2']);
});

test('insert confirmado stale ainda aciona reconciliação para atualizar contagem do post salvo', async () => {
  const client=makeClient({inserted:{id:'saved',post_id:'post-old',user_id:'user-a',parent_id:null,body:'Oi',created_at:'2026-01-01'}});
  let committed=null;
  const result=await comments.publishComment({client,postId:'post-old',userId:'user-a',body:'Oi',moderation:valid,isCurrent:()=>false,onCommitted:row=>{committed=row}});
  assert.equal(result.reason,'stale'); assert.equal(result.committed,true);
  assert.equal(committed.id,'saved');
});

test('reconcilia comentário na mesma conversa e rejeita post ou sessão diferentes sem tocar rascunho', () => {
  const active={postId:'p1',viewerId:'u1',comments:[],draft:'rascunho preservado'};
  const row={id:'c1',post_id:'p1',user_id:'u1',created_at:'2026-01-01'};
  assert.equal(comments.reconcileCommittedComment(active,row,{postId:'p1',viewerId:'u1',currentUserId:'u1',modalVisible:true}),true);
  assert.equal(comments.reconcileCommittedComment(active,row,{postId:'p2',viewerId:'u1',currentUserId:'u1',modalVisible:true}),false);
  assert.equal(comments.reconcileCommittedComment(active,row,{postId:'p1',viewerId:'u2',currentUserId:'u2',modalVisible:true}),false);
  assert.equal(comments.reconcileCommittedComment(active,row,{postId:'p1',viewerId:'u1',currentUserId:'u2',modalVisible:true}),false);
  assert.equal(active.comments.length,1); assert.equal(active.draft,'rascunho preservado');
});

test('RPC de contagem respeita backoff, não faz loop e tenta de novo após intervalo', async () => {
  let time=1000, calls=0;
  const client=makeClient(); client.rpc=async(name,args)=>{calls++;return calls===1?{data:null,error:new Error('temporary')}:{data:[{post_id:'p',comment_count:3}],error:null}};
  const controller=comments.createController({client,now:()=>time,countRetryBaseMs:500});
  const originalError=console.error; console.error=()=>{};
  try {
    await controller.loadCounts(['p']); await controller.loadCounts(['p']);
    assert.equal(calls,1); assert.equal(controller.countFor('p'),null);
    time+=499; await controller.loadCounts(['p']); assert.equal(calls,1);
    time+=1; await controller.loadCounts(['p']); assert.equal(calls,2); assert.equal(controller.countFor('p'),3);
  } finally { console.error=originalError; }
});

test('comentários paginam em blocos de 50 para limitar cada render', () => {
  assert.equal(comments.PAGE_SIZE,50);
  const html=require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
  assert.match(html,/comments\.js/);
});

test('fallback de app mantém open funcional com aviso caso comments.js não carregue', () => {
  const app=require('node:fs').readFileSync(require.resolve('../app.js'),'utf8');
  assert.match(app,/open\(post\)\{if\(!post\?\.id\)return;m\("Comentários indisponíveis: o recurso não carregou\. Atualize a página e tente novamente\."\)\}/);
});

test('insert stale atualiza RPC para o post de origem, mesmo fora do modal ativo', async () => {
  const client=makeClient();
  client.rpc=async(name,args)=>{client.calls.rpc.push({name,args});return {data:args.requested_post_ids.map(id=>({post_id:id,comment_count:8})),error:null}};
  const controller=comments.createController({client});
  let refresh;
  const originalWarn=console.warn; console.warn=()=>{};
  try {
    const result=await comments.publishComment({client,postId:'saved-post',userId:'old-user',body:'Oi',moderation:valid,isCurrent:()=>false,onCommitted:()=>{refresh=controller.refreshCounts(['saved-post'])}});
    assert.equal(result.reason,'stale');
    await refresh;
    assert.equal(controller.countFor('saved-post'),8);
    assert.deepEqual(client.calls.rpc[0].args.requested_post_ids,['saved-post']);
  } finally { console.warn=originalWarn; }
});

test('não limpa rascunho ao reabrir a mesma conversa nem apaga texto digitado depois do envio', () => {
  assert.equal(comments.shouldClearCommentDraft(1,2,'rascunho','enviado'),false);
  assert.equal(comments.shouldClearCommentDraft(2,2,'novo rascunho','enviado'),false);
  assert.equal(comments.shouldClearCommentDraft(2,2,'enviado','enviado'),true);
});

test('navegação mantém no DOM uma página de até 50 e permite alcançar todos os comentários', () => {
  const rows=Array.from({length:123},(_,i)=>({id:`c${i}`}));
  const pages=[0,1,2].map(page=>comments.commentsPage(rows,page));
  assert.deepEqual(pages.map(page=>page.length),[50,50,23]);
  assert.equal(new Set(pages.flat().map(row=>row.id)).size,123);
});
