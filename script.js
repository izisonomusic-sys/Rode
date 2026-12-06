const SUPABASE_URL=window.NOVESTRA_SUPABASE_URL, SUPABASE_KEY=window.NOVESTRA_SUPABASE_KEY;
const client=window.supabase&&SUPABASE_URL&&SUPABASE_KEY?window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY):null;
let currentSector='energie',selectedProvider='',selectedDepositNetwork='',selectedPayoutNetwork='',selectedCountry='Togo',selectedWithdrawalCountry='Togo',saspayMethods=[],saspayMethodsLoaded=false,balanceVisible=true,rawBalance=0,withdrawableBalance=0,toastTimer=null;
let activePage=null,pageStack=[];
const $=id=>document.getElementById(id);
let dailyRewardTimer=null;
const money=n=>Number(n||0).toLocaleString('fr-FR')+' FCFA';
function escapeHTML(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function showToast(message){const t=$('toast');if(!t)return;t.textContent=message;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2800)}
function navigateBack(){let previous=null;while(pageStack.length&&!previous){const candidate=pageStack.pop();if(candidate&&$('page-'+candidate))previous=candidate;}showPage(previous||'dashboard',true)}
function showPage(id,fromBack=false){const loading=$('app-loading');if(loading)loading.hidden=true;const authPages=['register','auth'];const protectedPages=['dashboard','shop','investments','activity','wallet','deposit','payment','withdraw','team','profil','bank','admin'];if(protectedPages.includes(id)&&!client){id='auth'}if(activePage&&activePage!==id&&!fromBack&&!authPages.includes(activePage)&&!authPages.includes(id)){pageStack.push(activePage);if(pageStack.length>30)pageStack.shift()}document.querySelectorAll('.page').forEach(p=>p.classList.add('hidden'));const page=$('page-'+id);if(!page)return;activePage=id;page.classList.remove('hidden');if(!authPages.includes(id)&&id!=='dashboard'){let back=page.querySelector('.page-back');if(!back){back=document.createElement('button');back.type='button';back.className='page-back';back.textContent='← Retour';back.addEventListener('click',navigateBack);page.insertBefore(back,page.firstElementChild);}}document.body.classList.toggle('auth-mode',authPages.includes(id));const nav=$('bottom-nav');if(nav)nav.classList.toggle('hidden',authPages.includes(id));document.querySelectorAll('.bottom-nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===id||(id==='dashboard'&&b.dataset.page==='dashboard')));window.scrollTo({top:0,behavior:'smooth'});if(id==='shop')renderSector(currentSector);if(id==='investments')loadMyInvestments();if(id==='admin')loadAdminDashboard();if(id==='activity')loadDashboard().catch(console.error);if(id==='wallet')loadTransactions();if(['team','profil','dashboard','deposit','withdraw','bank'].includes(id))loadDashboard().catch(console.error);if(id==='team')loadTeam();if(id==='profil'){loadProfileStats();refreshAdminVisibility();}if(id==='withdraw'){loadWithdrawalHistory();loadPayoutAccount();loadSasPayMethods()}if(id==='bank'){loadPayoutAccount();loadSasPayMethods()}if(id==='deposit')loadSasPayMethods()}
async function guardPage(id){if(!client){showPage('auth');return}const {data,error}=await client.auth.getSession();if(error||!data.session){showPage('auth');return}if(id==='admin'){const {data:isAdmin,error:adminError}=await client.rpc('is_novestra_admin');if(adminError||!isAdmin){showToast('Accès réservé à l’administration.');return}}showPage(id)}
function togglePassword(id,button){const field=$(id);if(!field)return;field.type=field.type==='password'?'text':'password';button.textContent=field.type==='password'?'Afficher':'Masquer'}
function setMessage(id,message,type=''){const el=$(id);if(el){el.textContent=message;el.className='notice'+(type?' '+type:'')}}
async function edgeErrorMessage(error){try{const response=error?.context;if(response&&typeof response.clone==='function'){const body=await response.clone().json();if(body?.error)return String(body.error);if(body?.message)return String(body.message)}}catch(_){}return error?.message||'Erreur de communication avec le serveur.'}
function renderDailyReward(lastClaimedAt){const button=$('daily-reward-button'),label=$('daily-reward-countdown');if(!button||!label)return;const next=lastClaimedAt?new Date(new Date(lastClaimedAt).getTime()+86400000):new Date(0);const remaining=Math.max(0,Math.ceil((next.getTime()-Date.now())/1000));if(remaining<=0){button.disabled=false;button.textContent='Réclamer 50 FCFA';label.textContent='Votre récompense est disponible maintenant.';return}button.disabled=true;button.textContent='Déjà réclamée';const hh=String(Math.floor(remaining/3600)).padStart(2,'0'),mm=String(Math.floor((remaining%3600)/60)).padStart(2,'0'),ss=String(remaining%60).padStart(2,'0');label.textContent='Prochaine récompense dans '+hh+':'+mm+':'+ss}
function startDailyRewardClock(lastClaimedAt){renderDailyReward(lastClaimedAt);if(dailyRewardTimer)clearInterval(dailyRewardTimer);dailyRewardTimer=setInterval(()=>renderDailyReward(lastClaimedAt),1000)}
async function claimDailyReward(){const button=$('daily-reward-button');if(button)button.disabled=true;try{const {data,error}=await client.rpc('claim_daily_reward');if(error)throw error;if(data?.claimed){showToast('50 FCFA crédités sur votre solde !');await loadDashboard();}else{startDailyRewardClock(new Date(new Date(data.next_available_at).getTime()-86400000).toISOString());showToast('Votre prochaine récompense sera disponible après 24 heures.')}}catch(e){showToast(await edgeErrorMessage(e));if(button)button.disabled=false}}
function phoneValue(prefixId,inputId){const prefix=$(prefixId).value,raw=$(inputId).value.trim();if(raw.startsWith('+')){const international='+'+raw.slice(1).replace(/\D/g,'');if(/^\+[1-9]\d{7,14}$/.test(international))return international;throw Error('Vérifiez le numéro international saisi.')}let n=raw.replace(/\D/g,'');if(n.startsWith('00'))n=n.slice(2);if(n.startsWith('0'))n=n.slice(1);const dial=prefix.replace(/\D/g,'');if(n.startsWith(dial))n=n.slice(dial.length);if(n.length<6||n.length>12)throw Error('Vérifiez le numéro de téléphone saisi.');return prefix+n}
async function register(){const b=$('register-button');try{if(!client)throw Error('La connexion à Supabase n’est pas configurée.');const phone=phoneValue('register-country','register-phone'),password=$('register-password').value,confirm=$('register-confirm').value,referral=$('referral-code').value.trim().toUpperCase();if(password.length<8)throw Error('Le mot de passe doit contenir au moins 8 caractères.');if(password!==confirm)throw Error('Les deux mots de passe ne correspondent pas.');b.disabled=true;setMessage('register-message','Création du compte…');const {data,error}=await client.auth.signUp({phone,password,options:{data:{referral_code:referral||null}}});if(error)throw error;if(!data.session){setMessage('register-message','Votre inscription est enregistrée. La confirmation téléphonique doit être effectuée avant la première connexion.','success');showCommunityWelcome();return}setMessage('register-message','Compte créé avec succès.','success');await loadDashboard();showPage('dashboard');showCommunityWelcome();showToast('Bienvenue chez NOVESTRA !')}catch(e){setMessage('register-message',e.message||'Inscription impossible.')}finally{b.disabled=false}}
async function login(){const b=$('login-button');try{if(!client)throw Error('La connexion à Supabase n’est pas configurée.');const phone=phoneValue('login-country','login-phone'),password=$('login-password').value;b.disabled=true;setMessage('auth-message','Connexion…');const {error}=await client.auth.signInWithPassword({phone,password});if(error)throw error;await loadDashboard();showPage('dashboard')}catch(e){setMessage('auth-message',e.message||'Connexion impossible.')}finally{b.disabled=false}}
async function loadDashboard(){if(!client)return;const {data:{user}}=await client.auth.getUser();if(!user)return;const {data,error}=await client.from('profiles').select('phone,balance,total_deposits,total_withdrawals,referral_code,created_at,welcome_bonus_locked,referral_bonus_locked,uninvested_deposit_balance,first_deposit_completed_at,daily_reward_last_claimed_at').eq('id',user.id).single();if(error)throw error;rawBalance=Number(data.balance||0);withdrawableBalance=Math.max(0,rawBalance-Number(data.welcome_bonus_locked||0)-Number(data.referral_bonus_locked||0)-Number(data.uninvested_deposit_balance||0));startDailyRewardClock(data.daily_reward_last_claimed_at);const displayPhone=data.phone||user.phone||'—';['member-phone','profile-phone-value'].forEach(id=>{if($(id))$(id).textContent=displayPhone});if($('welcome-name'))$('welcome-name').textContent=(displayPhone.slice(-4)||'membre');if($('profile-phone'))$('profile-phone').textContent=displayPhone;if($('profile-code'))$('profile-code').textContent=data.referral_code||'—';if($('my-referral-code'))$('my-referral-code').textContent=data.referral_code||'—';if($('header-avatar'))$('header-avatar').textContent=(displayPhone.replace(/\D/g,'').slice(-1)||'N');updateBalanceDisplay();
if($('profile-masked-phone'))$('profile-masked-phone').textContent=maskPhone(displayPhone);refreshAdminVisibility();
if($('profile-joined'))$('profile-joined').textContent='▦ Membre depuis '+new Date(data.created_at||user.created_at).toLocaleDateString('fr-FR');
if($('profile-total-deposits'))$('profile-total-deposits').textContent=money(data.total_deposits||0);
if($('profile-total-withdrawals'))$('profile-total-withdrawals').textContent=money(data.total_withdrawals||0);
if($('profile-stat-deposits'))$('profile-stat-deposits').textContent=compactMoney(data.total_deposits||0);
if($('profile-stat-withdrawals'))$('profile-stat-withdrawals').textContent=compactMoney(data.total_withdrawals||0);
if($('profile-balance'))$('profile-balance').textContent=balanceVisible?money(rawBalance):'•••••• FCFA';const invite=location.origin+location.pathname+'?code='+encodeURIComponent(data.referral_code||'');if($('my-referral-link'))$('my-referral-link').textContent=invite;if($('profile-balance'))$('profile-balance').textContent=money(rawBalance);if($('deposit-balance'))$('deposit-balance').textContent=money(rawBalance);if($('withdraw-balance'))$('withdraw-balance').textContent=money(withdrawableBalance);/* L’historique complet est chargé uniquement dans la page Historique. */}
function maskPhone(phone){const digits=String(phone||'').replace(/\D/g,'');if(digits.length<6)return phone||'Membre NOVESTRA';return '+'+digits.slice(0,2)+digits.slice(2,-3).replace(/\d/g,'*')+digits.slice(-3)}
function compactMoney(value){const n=Number(value||0);return n>=1000000?(n/1000000).toFixed(1).replace('.',',')+' M F':n>=1000?Math.round(n/1000)+' k F':Math.round(n)+' F'}
async function loadProfileStats(){if(!client)return;const {data,error}=await client.rpc('my_referral_summary');if(error){console.error(error);return}const row=(data||[])[0]||{};if($('profile-referral-count'))$('profile-referral-count').textContent=Number(row.invited_total||0).toLocaleString('fr-FR')}
function updateBalanceDisplay(){const value=balanceVisible?money(rawBalance):'•••••• FCFA';['balance','wallet-balance','profile-balance','deposit-balance'].forEach(id=>{if($(id))$(id).textContent=value})}
function toggleBalance(){balanceVisible=!balanceVisible;updateBalanceDisplay()}
async function loadRecentTransactions(userId){const {data,error}=await client.from('transactions').select('type,amount,status,created_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(5);if(error){console.error(error);return}const html=transactionMarkup(data||[]);if($('dashboard-transactions')){$('dashboard-transactions').innerHTML=html||'<div class="empty-state">Aucune opération pour le moment.</div>'}if($('transaction-history'))$('transaction-history').innerHTML=html||'<div class="empty-state">Aucune opération enregistrée.</div>';if($('profile-history'))$('profile-history').innerHTML=html||'<div class="empty-state">Aucune opération enregistrée.</div>'}
function transactionMarkup(rows){return rows.map(t=>{const label={deposit:'Dépôt',withdrawal:'Retrait',purchase:'Achat',commission:'Commission',refund:'Remboursement'}[t.type]||t.type;const status={completed:'Terminé',pending:'En attente',failed:'Échoué',cancelled:'Annulé'}[t.status]||t.status;return '<div class="profile-line"><span>'+escapeHTML(label)+' · '+escapeHTML(new Date(t.created_at).toLocaleDateString('fr-FR'))+'</span><b>'+escapeHTML(money(t.amount))+' · '+escapeHTML(status)+'</b></div>'}).join('')}
async function loadTransactions(){if(!client)return;const {data:{user}}=await client.auth.getUser();if(!user)return;const {data,error}=await client.from('transactions').select('type,amount,status,created_at').eq('user_id',user.id).order('created_at',{ascending:false}).limit(30);if(error){console.error(error);return}if($('transaction-history'))$('transaction-history').innerHTML=transactionMarkup(data||[])||'<div class="empty-state">Aucune opération enregistrée pour le moment.</div>'}
function categoryLabel(category){return ({solaire:'Énergie',petrole:'Énergie',energie:'Énergie',machines:'Industrie',industrie:'Industrie',technologie:'Technologie'})[category]||'Projet'}
function categoryImage(category){return ({solaire:'https://images.unsplash.com/photo-1509391366360-2e959784a276?auto=format&fit=crop&w=900&q=80',petrole:'https://images.unsplash.com/photo-1513828583688-c52646b5b2f2?auto=format&fit=crop&w=900&q=80',energie:'https://images.unsplash.com/photo-1473341304170-971cad6e1f2b?auto=format&fit=crop&w=900&q=80',machines:'https://images.unsplash.com/photo-1581092921461-eab62e97a780?auto=format&fit=crop&w=900&q=80',industrie:'https://images.unsplash.com/photo-1581092921461-eab62e97a780?auto=format&fit=crop&w=900&q=80',technologie:'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=900&q=80'})[category]||'https://images.unsplash.com/photo-1473341304170-971cad6e1f2b?auto=format&fit=crop&w=900&q=80'}
function projectCard(p){const img=p.image_url||categoryImage(p.category),upcoming=p.publication_status==='upcoming';return '<article class="project-card"><div class="project-image" style="background-image:url(&quot;'+escapeHTML(img)+'&quot;)"></div><div class="project-body"><h3>'+escapeHTML(p.name)+'</h3><div class="project-metrics"><div class="project-metric"><span>Montant investi</span><b>'+escapeHTML(money(p.price))+'</b></div><div class="project-metric"><span>Gain journalier</span><b>'+escapeHTML(money(p.daily_yield))+'</b></div><div class="project-metric"><span>Durée</span><b>'+escapeHTML(p.duration_days||'—')+' jours</b></div><div class="project-metric"><span>Gain total</span><b>'+escapeHTML(money(p.total_return))+'</b></div></div><button class="project-open" '+(upcoming?'disabled':'onclick="buyProduct('+Number(p.id)+')"')+'>Acheter</button></div></article>'}
async function buyProduct(productId){if(!client)return showPage('auth');if(!confirm('Confirmer votre achat ? Le montant du projet sera débité de votre solde NOVESTRA.'))return;const button=document.querySelector('.project-open[onclick="buyProduct('+Number(productId)+')"]');if(button)button.disabled=true;try{const {data,error}=await client.rpc('purchase_product',{p_product_id:productId});if(error)throw error;await loadDashboard();await loadMyInvestments();showToast('Achat confirmé. Votre investissement est enregistré.')}catch(error){showToast(error.message||'Impossible de confirmer cet achat.')}finally{if(button)button.disabled=false}}

async function fetchProducts(){if(!client)return [];const {data,error}=await client.from('products').select('id,name,description,category,price,daily_yield,duration_days,total_return,image_url,publication_status').or('and(is_active.eq.true,returns_verified.eq.true),publication_status.eq.upcoming').order('created_at',{ascending:false});if(error){console.error(error);return []}return data||[]}
function sortProductsByPrice(rows){return [...rows].sort((a,b)=>{const priceA=Number(a.price)||0,priceB=Number(b.price)||0;return priceA-priceB||String(a.name||'').localeCompare(String(b.name||''),'fr')})}
async function renderSector(sector){const box=$('sector-results');if(!box)return;box.innerHTML='<div class="empty-state">Chargement du catalogue…</div>';if(!client){box.innerHTML='<div class="empty-state">Connectez-vous pour consulter le catalogue.</div>';return}const rows=await fetchProducts();const filtered=rows.filter(p=>p.category===sector||(sector==='energie'&&['solaire','petrole'].includes(p.category))||(sector==='industrie'&&p.category==='machines'));const ordered=sortProductsByPrice(filtered);box.innerHTML=ordered.length?ordered.map(projectCard).join(''):'<div class="empty-state">Aucun projet vérifié n’est publié dans cette catégorie pour le moment.</div>'}
let myInvestments=[],investmentFilter='all';
async function loadMyInvestments(){const box=$('investments-list');if(!client||!box)return;box.innerHTML='<div class="empty-state">Chargement de vos investissements…</div>';const {data:{user},error:userError}=await client.auth.getUser();if(userError||!user){box.innerHTML='<div class="empty-state">Connectez-vous pour consulter vos investissements.</div>';return}const {data,error}=await client.from('user_investments').select('id,amount_paid,total_return,total_paid,duration_days,payout_count,next_payout_at,start_date,end_date,status,created_at,products(name,category,image_url)').eq('user_id',user.id).order('created_at',{ascending:false});if(error){console.error(error);box.innerHTML='<div class="empty-state">Impossible de charger vos investissements pour le moment.</div>';return}myInvestments=data||[];const total=myInvestments.reduce((sum,x)=>sum+Number(x.amount_paid||0),0);if($('investment-count'))$('investment-count').textContent=myInvestments.length;if($('investment-total'))$('investment-total').textContent=money(total);renderMyInvestments()}
function filterInvestments(filter,button){investmentFilter=filter;document.querySelectorAll('.investment-filters .filter').forEach(x=>x.classList.remove('active'));button.classList.add('active');renderMyInvestments()}
function renderMyInvestments(){const box=$('investments-list');if(!box)return;const rows=myInvestments.filter(x=>investmentFilter==='all'||x.status===investmentFilter);if(!rows.length){box.innerHTML='<div class="empty-state">'+(myInvestments.length?'Aucun investissement dans cette catégorie.':'Vous n’avez pas encore acheté de projet. Vos investissements apparaîtront ici après chaque achat confirmé.')+'</div>';return}box.innerHTML=rows.map(x=>{const product=Array.isArray(x.products)?x.products[0]:x.products;const status={active:'Actif',completed:'Terminé',pending:'En attente',cancelled:'Annulé'}[x.status]||x.status;const category={solaire:'Énergie solaire',petrole:'Énergie',energie:'Énergie',machines:'Industrie',industrie:'Industrie',technologie:'Technologie'}[product?.category]||'Projet NOVESTRA';const img=product?.image_url||categoryImage(product?.category||'energie');return '<article class="investment-card"><div class="investment-thumb" style="background-image:url(&quot;'+escapeHTML(img)+'&quot;)"></div><div class="investment-content"><div class="investment-title-row"><span>'+escapeHTML(category)+'</span><b class="investment-status status-'+escapeHTML(x.status)+'">'+escapeHTML(status)+'</b></div><h3>'+escapeHTML(product?.name||'Projet NOVESTRA')+'</h3><strong>'+escapeHTML(money(x.amount_paid))+'</strong><small>Investi le '+escapeHTML(x.start_date?new Date(x.start_date).toLocaleDateString('fr-FR'):'—')+'</small>'+'<small>Gains crédités : '+escapeHTML(money(x.total_paid||0))+' / '+escapeHTML(money(x.total_return||0))+'</small><small>Échéances : '+escapeHTML(x.payout_count||0)+' / '+escapeHTML(x.duration_days||0)+'</small>'+(x.end_date?'<small>Fin prévue : '+escapeHTML(new Date(x.end_date).toLocaleDateString('fr-FR'))+'</small>':'')+'</div></article>'}).join('')}

let adminProjectRows=[];
async function refreshAdminVisibility(){if(!client)return;const {data,error}=await client.rpc('is_novestra_admin');const b=$('admin-profile-button');if(b)b.classList.toggle('hidden',!!error||!data);}
async function loadAdminDashboard(){
 const {data:isAdmin,error:authError}=await client.rpc('is_novestra_admin');if(authError||!isAdmin){showToast('Accès administrateur refusé.');showPage('profil');return;}
 const [stats,projects]=await Promise.all([client.rpc('admin_dashboard_summary'),client.rpc('admin_list_projects')]);
 if(stats.error){$('admin-stats').textContent=stats.error.message;return;}
 const x=stats.data||{};const cards=[['Utilisateurs',x.users],['Dépôts en attente',x.deposits_pending],['Dépôts approuvés',x.deposits_approved],['Retraits en attente',x.withdrawals_pending],['Retraits approuvés',x.withdrawals_approved],['Projets',x.projects],['Investissements',x.investments],['Montant investi',money(x.invested_amount)],['Gains versés',money(x.paid_gains)]];
 $('admin-stats').innerHTML=cards.map(c=>'<article><small>'+escapeHTML(c[0])+'</small><strong>'+escapeHTML(c[1]??0)+'</strong></article>').join('');
 if(projects.error){$('admin-project-list').textContent=projects.error.message;return;}
 adminProjectRows=projects.data||[];
 $('admin-project-list').innerHTML=adminProjectRows.map(p=>'<article class="admin-project-row"><div><b>'+escapeHTML(p.name)+'</b><small>'+escapeHTML(p.category)+' · '+escapeHTML(money(p.price))+' · '+escapeHTML(p.duration_days)+' jours · Gain '+escapeHTML(money(p.total_return))+'</small><small>Statut : '+escapeHTML(p.publication_status||'draft')+'</small></div><button class="btn btn-ghost" onclick="editAdminProject('+Number(p.id)+')">Modifier</button></article>').join('')||'<div class="empty-state">Aucun projet créé.</div>';
 await loadAdminWithdrawals();
}
async function loadAdminWithdrawals(){
 const box=$('admin-withdrawal-list');if(!box)return;
 const {data,error}=await client.rpc('admin_list_withdrawals_for_payout');
 if(error){box.textContent=error.message;return;}
 const rows=data||[];
 box.innerHTML=rows.map(w=>{
  const processing=w.status==='processing';
  const state=processing?'Versement en cours / à vérifier':'En attente de validation';
  return '<article class="admin-project-row"><div><b>'+escapeHTML(money(w.amount))+' · '+escapeHTML(w.member_phone||'Membre')+'</b><small>'+escapeHTML(w.recipient_name||'')+' · '+escapeHTML(w.provider||'')+' · '+escapeHTML(w.phone_number||'')+'</small><small>'+escapeHTML(w.saspay_network||'')+' · '+escapeHTML(w.country_code||'')+' · Net à envoyer : '+escapeHTML(money(w.net_amount||0))+' · Frais : '+escapeHTML(money(w.fee_amount||0))+'</small><small>'+escapeHTML(state)+' · '+escapeHTML(new Date(w.created_at).toLocaleString('fr-FR'))+'</small></div><div class="admin-withdraw-actions"><button class="btn btn-primary" onclick="adminApproveWithdrawal(\''+escapeHTML(w.id)+'\')">'+(processing?'Reprendre / vérifier':'Approuver et envoyer via SasPay')+'</button>'+(processing?'':'<button class="btn btn-ghost" onclick="adminRejectWithdrawal(\''+escapeHTML(w.id)+'\')">Refuser et rembourser</button>')+'</div></article>';
 }).join('')||'<div class="empty-state">Aucun retrait en attente.</div>';
}
async function adminApproveWithdrawal(id){
 const button=event?.currentTarget;if(button)button.disabled=true;
 try{
  const {data,error}=await client.functions.invoke('saspay-payments',{body:{action:'admin_approve_withdrawal',request_id:id}});
  if(error)throw new Error(await edgeErrorMessage(error));
  if(data?.error)throw new Error(data.error);
  if(data?.final_status==='approved'||data?.status==='SUCCESS')showToast('SasPay a confirmé le versement. Retrait approuvé.');
  else showToast(data?.message||'Demande transmise. Le retrait reste en cours de vérification.');
  await loadAdminWithdrawals();await loadAdminDashboardStatsOnly();
 }catch(e){showToast(e.message||'Échec de la validation SasPay.');await loadAdminWithdrawals();}
 finally{if(button)button.disabled=false;}
}
async function adminRejectWithdrawal(id){
 if(!confirm('Refuser ce retrait et rembourser le montant au membre ?'))return;
 try{const {data,error}=await client.rpc('admin_resolve_withdrawal',{p_request_id:id,p_approved:false});if(error)throw error;showToast(data==='rejected'?'Retrait refusé et montant remboursé.':'Statut : '+data);await loadAdminWithdrawals();await loadAdminDashboardStatsOnly();}
 catch(e){showToast(e.message||'Impossible de refuser ce retrait.');}
}
async function loadAdminDashboardStatsOnly(){
 const {data,error}=await client.rpc('admin_dashboard_summary');if(error)return;
 const x=data||{};const cards=[['Utilisateurs',x.users],['Dépôts en attente',x.deposits_pending],['Dépôts approuvés',x.deposits_approved],['Retraits en attente',x.withdrawals_pending],['Retraits approuvés',x.withdrawals_approved],['Projets',x.projects],['Investissements',x.investments],['Montant investi',money(x.invested_amount)],['Gains versés',money(x.paid_gains)]];
 $('admin-stats').innerHTML=cards.map(c=>'<article><small>'+escapeHTML(c[0])+'</small><strong>'+escapeHTML(c[1]??0)+'</strong></article>').join('');
}
function updateAdminProjectTotal(){const d=Number($('admin-project-days')?.value),g=Number($('admin-project-daily')?.value);$('admin-project-total').value=d>0&&$('admin-project-daily').value!==''?Math.round(d*g*100)/100:'';}
$('admin-project-days')?.addEventListener('input',updateAdminProjectTotal);$('admin-project-daily')?.addEventListener('input',updateAdminProjectTotal);
function editAdminProject(id){const p=adminProjectRows.find(x=>Number(x.id)===Number(id));if(!p)return;$('admin-project-id').value=p.id;$('admin-project-name').value=p.name;$('admin-project-category').value=p.category;$('admin-project-description').value=p.description||'';$('admin-project-price').value=p.price;$('admin-project-days').value=p.duration_days;$('admin-project-daily').value=p.daily_yield;$('admin-project-total').value=p.total_return;updateAdminProjectTotal();$('admin-project-image').value=p.image_url||'';$('admin-project-status').value=p.publication_status||'draft';$('admin-form-title').textContent='Modifier le projet';window.scrollTo({top:0,behavior:'smooth'});}
function resetAdminProjectForm(){const f=$('admin-project-form');if(f)f.reset();$('admin-project-id').value='';$('admin-form-title').textContent='Créer un projet';setMessage('admin-project-message','');}
async function saveAdminProject(){
 const b=$('admin-save-button');b.disabled=true;setMessage('admin-project-message','Enregistrement du projet…');
 try{
  const {data:isAdmin,error:ae}=await client.rpc('is_novestra_admin');if(ae||!isAdmin)throw Error('Accès administrateur refusé.');
  let imageUrl=$('admin-project-image').value.trim();const file=$('admin-project-file').files?.[0];
  if(file){if(file.size>10*1024*1024)throw Error('Image trop volumineuse : 10 Mo maximum.');if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Format accepté : JPEG, PNG ou WebP.');const path=Date.now()+'-'+file.name.replace(/[^a-zA-Z0-9._-]/g,'-');const {error:upError}=await client.storage.from('novestra-projects').upload(path,file,{upsert:false,contentType:file.type});if(upError)throw upError;imageUrl=client.storage.from('novestra-projects').getPublicUrl(path).data.publicUrl;}
  const {data,error}=await client.rpc('admin_save_project',{p_id:$('admin-project-id').value?Number($('admin-project-id').value):null,p_name:$('admin-project-name').value.trim(),p_description:$('admin-project-description').value.trim(),p_category:$('admin-project-category').value,p_price:Number($('admin-project-price').value),p_daily_yield:Number($('admin-project-daily').value),p_duration_days:Number($('admin-project-days').value),p_image_url:imageUrl,p_status:$('admin-project-status').value});
  if(error)throw error;resetAdminProjectForm();setMessage('admin-project-message','Projet enregistré (#'+data+').','success');await loadAdminDashboard();
 }catch(e){setMessage('admin-project-message',e.message||'Impossible d’enregistrer le projet.');}finally{b.disabled=false;}
}

async function filterSector(sector,button){if(!['energie','industrie','technologie'].includes(sector))return;currentSector=sector;document.querySelectorAll('#page-shop .filter-row .filter').forEach(x=>x.classList.remove('active'));button.classList.add('active');renderSector(sector)}
async function renderOffers(){const box=$('offers-list');if(!box)return;box.innerHTML='<div class="empty-state">Chargement…</div>';const rows=sortProductsByPrice(await fetchProducts());box.innerHTML=rows.length?rows.map(projectCard).join(''):'<div class="empty-state">Aucune offre vérifiée n’est disponible actuellement.</div>'}
// selectedWithdrawalCountry is initialized with the other page state above.
function toggleCountryPicker(menuId){const menu=$(menuId);if(!menu)return;const opening=menu.classList.contains('hidden');document.querySelectorAll('.country-menu').forEach(x=>x.classList.add('hidden'));menu.classList.toggle('hidden',!opening);const trigger=menu.parentElement.querySelector('.country-trigger');if(trigger)trigger.setAttribute('aria-expanded',String(opening))}
function countryIso(country){return ({'Togo':'TG','Bénin':'BJ','Côte d’Ivoire':'CI','Sénégal':'SN','Burkina Faso':'BF','Cameroun':'CM'})[country]||''}
function countryCurrency(code){return code==='CM'?'XAF':'XOF'}
function countryName(code){return ({TG:'Togo',BJ:'Bénin',CI:'Côte d’Ivoire',SN:'Sénégal',BF:'Burkina Faso',CM:'Cameroun'})[code]||'Togo'}
function countryFlag(code){return ({TG:'🇹🇬',BJ:'🇧🇯',CI:'🇨🇮',SN:'🇸🇳',BF:'🇧🇫',CM:'🇨🇲'})[code]||'🏳️'}
function syncDepositButton(){const button=document.querySelector('#page-deposit button[onclick="continueDeposit()"]');if(button){const ready=saspayMethodsLoaded&&!!selectedDepositNetwork&&!!selectedProvider;button.disabled=!ready;button.textContent=ready?'Payer →':(saspayMethodsLoaded?'Aucun moyen disponible':'Chargement des moyens de paiement…');}}
async function loadSasPayMethods(){
 if(!client)return;
 saspayMethodsLoaded=false;syncDepositButton();
 try{
  const {data,error}=await client.functions.invoke('saspay-payments',{body:{action:'get_payment_methods'}});
  if(error)throw error;if(data?.error)throw new Error(data.error);
  saspayMethods=Array.isArray(data?.methods)?data.methods:[];
  saspayMethodsLoaded=true;renderDepositMethods(selectedCountry);updatePayoutProviders();syncDepositButton();if(activePage==='bank')loadPayoutAccount();
 }catch(e){
  console.error('Catalogue SasPay indisponible',e);
  saspayMethods=[];saspayMethodsLoaded=false;
  renderDepositMethods(selectedCountry);updatePayoutProviders();syncDepositButton();
  const caption=$('provider-caption');
  if(caption)caption.textContent='Erreur SasPay : '+(e?.message||'réponse du catalogue illisible')+'. Les opérateurs ne sont pas affichés pour éviter de proposer un réseau incorrect.';
 }
}
function renderDepositMethods(country){
 const code=countryIso(country),items=saspayMethods.filter(x=>x.country===code&&x.payin_enabled);
 const grid=document.querySelector('.operator-grid'),caption=$('provider-caption');
 if(caption)caption.textContent=items.length?'Moyens de paiement activés sur votre compte SasPay.':'Aucun moyen confirmé pour ce pays sur le compte marchand.';
 if(grid)grid.innerHTML=items.map((m,i)=>'<button type="button" class="operator '+(i===0?'selected':'')+'" data-provider="'+escapeHTML(m.provider)+'" data-network="'+escapeHTML(m.network)+'" data-otp="'+(m.otp_required?'1':'0')+'" data-otp-instructions="'+escapeHTML(m.otp_instructions||'')+'" onclick="selectProvider(this)"><span class="operator-logo '+(i===0?'tmoney':'moov')+'">'+escapeHTML(m.provider.slice(0,1))+'</span><b>'+escapeHTML(m.provider)+'</b><small>'+escapeHTML(country)+'</small></button>').join('')||'<p class="empty-state">Les moyens de paiement seront affichés après lecture du catalogue SasPay.</p>';
 selectedProvider=items[0]?.provider||'';selectedDepositNetwork=items[0]?.network||'';
 syncDepositButton();
 const otp=$('deposit-otp-wrap');if(otp)otp.classList.toggle('hidden',!items[0]?.otp_required);
 const otpNote=$('deposit-otp-instructions');if(otpNote)otpNote.textContent=items[0]?.otp_instructions||'';
}
function updatePayoutProviders(){
 const country=$('payout-country')?.value||'TG',items=saspayMethods.filter(x=>x.country===country&&x.payout_enabled);
 const select=$('payout-provider');if(!select)return;
 const previous=select.value;
 select.innerHTML=items.map(m=>'<option value="'+escapeHTML(m.provider)+'" data-network="'+escapeHTML(m.network)+'">'+escapeHTML(m.provider)+'</option>').join('');
 if(items.some(m=>m.provider===previous))select.value=previous;
 selectedPayoutNetwork=items.find(m=>m.provider===select.value)?.network||items[0]?.network||'';
 const note=$('payout-method-note');if(note)note.textContent=items.length?'Méthodes de retrait listées par SasPay pour votre compte marchand.':'Aucun moyen de retrait confirmé pour ce pays.';
}
function updateWithdrawalProviders(){
 const country=countryIso(selectedWithdrawalCountry||'Togo'),items=saspayMethods.filter(x=>x.country===country&&x.payout_enabled),select=$('withdraw-provider');if(!select)return;
 const previous=select.value;select.innerHTML=items.map(m=>'<option value="'+escapeHTML(m.provider)+'">'+escapeHTML(m.provider)+'</option>').join('');
 if(items.some(m=>m.provider===previous))select.value=previous;
 if(!items.length)select.innerHTML='<option value="">Aucun opérateur disponible</option>';
}
function selectCountry(button,flow='deposit'){
 const country=button.dataset.country,flag=button.dataset.flag||'🏳️',currency=button.dataset.currency||'XOF',code=countryIso(country);
 const isDeposit=flow==='deposit';
 if(isDeposit){selectedCountry=country;if($('deposit-country-label'))$('deposit-country-label').textContent=flag+' '+country;renderDepositMethods(country);}
 else{selectedWithdrawalCountry=country;if($('withdraw-country-label'))$('withdraw-country-label').textContent=flag+' '+country;}
 const menu=$(flow+'-country-menu');if(menu)menu.classList.add('hidden');
 const trigger=menu?.parentElement.querySelector('.country-trigger');if(trigger)trigger.setAttribute('aria-expanded','false');
 if(!isDeposit){const countrySelect=$('payout-country');if(countrySelect){countrySelect.value=code;updatePayoutProviders();}updateWithdrawalProviders();}
 if($('withdraw-country-note')&&!isDeposit)$('withdraw-country-note').textContent='Pays : '+country+' · Devise : '+currency+'. Le retrait reste soumis à la validation de la demande.';
}

function selectProvider(button){document.querySelectorAll('.operator').forEach(x=>x.classList.remove('selected'));button.classList.add('selected');selectedProvider=button.dataset.provider;selectedDepositNetwork=button.dataset.network||'';syncDepositButton();const wrap=$('deposit-otp-wrap');if(wrap)wrap.classList.toggle('hidden',button.dataset.otp!=='1');const note=$('deposit-otp-instructions');if(note)note.textContent=button.dataset.otpInstructions||''}
function setAmount(value,button){$('deposit-amount').value=value;document.querySelectorAll('.amount-grid button').forEach(x=>x.classList.remove('selected'));button.classList.add('selected')}
function clearAmountPreset(){document.querySelectorAll('.amount-grid button').forEach(x=>x.classList.remove('selected'))}
async function continueDeposit(){
 const amount=Number($('deposit-amount').value),phone=$('deposit-phone').value.trim();
 const first=$('deposit-first-name').value.trim(),last=$('deposit-last-name').value.trim(),email=$('deposit-email').value.trim().toLowerCase();
 const country=countryIso(selectedCountry),otp=$('deposit-otp')?.value.trim()||'';
 if(!client){setMessage('deposit-message','Connexion à Supabase indisponible.');return}
 if(!saspayMethodsLoaded||!country||!selectedDepositNetwork||!selectedProvider||!saspayMethods.some(m=>m.country===country&&m.network===selectedDepositNetwork&&m.provider===selectedProvider&&m.payin_enabled)){setMessage('deposit-message','Le catalogue SasPay n’est pas encore prêt ou aucun moyen de paiement actif n’est sélectionné. Attendez le chargement, puis choisissez un opérateur disponible.');syncDepositButton();return}
 if(!Number.isSafeInteger(amount)||amount<3000||amount>5000000){setMessage('deposit-message','Montant autorisé : 3 000 à 5 000 000.');return}
 if(first.length<2||last.length<2){setMessage('deposit-message','Saisissez votre prénom et votre nom.');return}
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){setMessage('deposit-message','Saisissez une adresse e-mail valide. SasPay l’exige pour créer le paiement.');return}
 if(!/^[+0-9 ()-]{7,22}$/.test(phone)){setMessage('deposit-message','Vérifiez le numéro du portefeuille.');return}
 const button=document.querySelector('#page-deposit button[onclick="continueDeposit()"]');if(button)button.disabled=true;
 setMessage('deposit-message','Vérification du moyen de paiement et envoi à SasPay…');
 try{
  const {data,error}=await client.functions.invoke('saspay-payments',{body:{action:'create_payment',amount,provider:selectedProvider,network:selectedDepositNetwork,country,phone,first_name:first,last_name:last,email,otp}});
  if(error)throw error;if(data&&data.error)throw new Error(data.error);
  if(!data.request_id)throw new Error('Référence de dépôt manquante.');
  window.NOVESTRA_ACTIVE_DEPOSIT_REQUEST=data.request_id;window.NOVESTRA_DEPOSIT_POLL_REMAINING=12;
  const status=$('deposit-live-status');if(status)status.classList.remove('hidden');
  if(data.checkout_url){
   if($('deposit-live-message'))$('deposit-live-message').textContent='Ouverture sécurisée de la page de paiement SasPay…';
   setMessage('deposit-message','Paiement créé. Redirection vers SasPay…','success');
   window.location.assign(data.checkout_url);return;
  }
  if($('deposit-live-message'))$('deposit-live-message').textContent='Demande envoyée. Vérifiez votre téléphone et validez la notification Mobile Money. Gardez cette page ouverte.';
  if($('deposit-live-reference'))$('deposit-live-reference').textContent='Référence : '+data.request_id;
  setMessage('deposit-message','Demande transmise. En attente de validation sur votre téléphone.','success');
  window.setTimeout(()=>verifyDepositStatus(true),8000);
 }catch(e){setMessage('deposit-message',await edgeErrorMessage(e))}
 finally{if(button)button.disabled=false}
}
async function verifyDepositStatus(automatic=false){
 const id=window.NOVESTRA_ACTIVE_DEPOSIT_REQUEST;if(!id){showToast('Aucune demande de dépôt active.');return}
 const button=$('verify-deposit-button');if(button&&!automatic)button.disabled=true;
 if($('deposit-live-message'))$('deposit-live-message').textContent='Vérification auprès de SasPay…';
 try{
  const {data,error}=await client.functions.invoke('saspay-payments',{body:{action:'verify_payment',request_id:id}});
  if(error)throw error;if(data&&data.error)throw new Error(data.error);
  if(data.status==='SUCCESS'){
   if($('deposit-live-message'))$('deposit-live-message').textContent='Paiement confirmé. Votre portefeuille a été crédité.';
   setMessage('deposit-message','Dépôt confirmé avec succès.','success');
   window.NOVESTRA_DEPOSIT_POLL_REMAINING=0;showToast('Dépôt confirmé.');await loadDashboard();
  }else if(data.status==='FAILED'||data.status==='CANCELLED'){
   if($('deposit-live-message'))$('deposit-live-message').textContent='Paiement échoué ou annulé. Aucun crédit effectué.';
   window.NOVESTRA_DEPOSIT_POLL_REMAINING=0;
  }else{
   if($('deposit-live-message'))$('deposit-live-message').textContent='Paiement en attente. Validez la demande sur votre téléphone.';
   if(automatic&&window.NOVESTRA_DEPOSIT_POLL_REMAINING>0){window.NOVESTRA_DEPOSIT_POLL_REMAINING--;window.setTimeout(()=>verifyDepositStatus(true),10000);}
  }
 }catch(e){if($('deposit-live-message'))$('deposit-live-message').textContent=e.message||'Vérification momentanément indisponible.'}
 finally{if(button&&!automatic)button.disabled=false}
}
function updateWithdrawalFeePreview(){
 const field=$('withdraw-amount'),box=$('withdraw-fee-preview');if(!field||!box)return;
 const amount=Number(field.value);
 if(!Number.isSafeInteger(amount)||amount<2000){box.innerHTML='<span>ⓘ</span> Frais de retrait : 10 %. Saisissez un montant entier d’au moins 2 000 FCFA.';return}
 const fee=Math.round(amount*0.10),net=amount-fee;
 box.innerHTML='<span>ⓘ</span> Montant demandé : <b>'+escapeHTML(money(amount))+'</b> · Frais (10 %) : <b>'+escapeHTML(money(fee))+'</b> · Vous recevrez : <b>'+escapeHTML(money(net))+'</b>.';
}
async function submitWithdrawal(){
 const amount=Number($('withdraw-amount').value),phone=$('withdraw-phone')?.value.trim()||'';
 const {data:account,error:accountError}=await client.from('payout_accounts').select('country_code,recipient_name,provider,phone_number,saspay_network,currency_code').maybeSingle();
 if(accountError||!account){setMessage('withdraw-message','Enregistrez d’abord votre compte de réception dans la rubrique Banque.');return}
 if(account.country_code!==countryIso(selectedWithdrawalCountry)){setMessage('withdraw-message','Le pays sélectionné ne correspond pas au compte enregistré. Modifiez d’abord votre compte de réception dans la rubrique Banque.');return}
 if(!account.saspay_network){setMessage('withdraw-message','La méthode de retrait de ce compte doit être confirmée dans le catalogue SasPay.');return}
 if(!/^[+0-9 ()-]{7,22}$/.test(phone)){setMessage('withdraw-message','Vérifiez le numéro Mobile Money.');return}
 if(!Number.isSafeInteger(amount)||amount<2000){setMessage('withdraw-message','Retrait minimum : 2 000 FCFA. Saisissez un montant entier.');return}
 const button=document.querySelector('#page-withdraw button[onclick="submitWithdrawal()"]');if(button)button.disabled=true;
 const fee=Math.round(amount*0.10),net=amount-fee;setMessage('withdraw-message','Enregistrement de votre demande : frais '+money(fee)+', montant net à recevoir '+money(net)+'…');
 let phoneWasUpdated=false;
 try{
  const provider=$('withdraw-provider')?.value||account.provider,method=saspayMethods.find(x=>x.country===account.country_code&&x.provider===provider&&x.payout_enabled);if(!method)throw new Error('Cet opérateur n’est pas disponible pour les retraits dans ce pays.');
  if(phone!==account.phone_number||provider!==account.provider){const {data:{user}}=await client.auth.getUser();const {error:updateError}=await client.from('payout_accounts').update({provider,phone_number:phone,saspay_network:method.network,currency_code:method.currency||account.currency_code,updated_at:new Date().toISOString()}).eq('user_id',user.id);if(updateError)throw updateError;phoneWasUpdated=true;}
  const {data,error}=await client.rpc('request_withdrawal',{p_amount:amount});if(error)throw error;
  setMessage('withdraw-message','Votre demande a été enregistrée. Titulaire : '+account.recipient_name+'. Numéro utilisé : '+phone+'. Montant demandé : '+money(amount)+'. Frais (10 %) : '+money(fee)+'. Montant net à recevoir : '+money(net)+'. Référence : '+data,'success');
  await loadPayoutAccount();await loadDashboard();await loadWithdrawalHistory();
 }catch(e){
  if(phoneWasUpdated){const {data:{user}}=await client.auth.getUser();const {error:rollbackError}=await client.from('payout_accounts').update({provider:account.provider,phone_number:account.phone_number,saspay_network:account.saspay_network,currency_code:account.currency_code}).eq('user_id',user.id);if(rollbackError)console.error('Restauration des coordonnées enregistrées impossible :',rollbackError);}
  setMessage('withdraw-message',e.message||'Impossible d’enregistrer le retrait.');
 }finally{if(button)button.disabled=false}
}
async function loadPayoutAccount(){
 if(!client)return;
 const {data,error}=await client.from('payout_accounts').select('country_code,recipient_name,provider,phone_number,updated_at,saspay_network,currency_code').maybeSingle();
 if(error){console.error(error);return}
 const summary=data?'<div class="profile-line"><span>Titulaire</span><b>'+escapeHTML(data.recipient_name)+'</b></div><div class="profile-line"><span>Pays</span><b>'+escapeHTML(data.country_code)+'</b></div><div class="profile-line"><span>Opérateur</span><b>'+escapeHTML(data.provider)+'</b></div><div class="profile-line"><span>Numéro</span><b>'+escapeHTML(data.phone_number)+'</b></div>':'Aucun compte enregistré.';
 if($('payout-account-summary'))$('payout-account-summary').innerHTML=summary;if($('withdraw-payout-summary'))$('withdraw-payout-summary').innerHTML=summary;
 const phoneField=$('withdraw-phone'),details=$('withdraw-account-details');
 if(data){
  selectedWithdrawalCountry=countryName(data.country_code);
  if($('withdraw-country-label'))$('withdraw-country-label').textContent=countryFlag(data.country_code)+' '+selectedWithdrawalCountry;
  if($('payout-country'))$('payout-country').value=data.country_code;
  updatePayoutProviders();
  updateWithdrawalProviders();
  if($('payout-provider'))$('payout-provider').value=data.provider;
  if($('withdraw-provider'))$('withdraw-provider').value=data.provider;
  if($('payout-name'))$('payout-name').value=data.recipient_name;
  if($('payout-phone'))$('payout-phone').value=data.phone_number;
  if(phoneField){phoneField.value=data.phone_number;phoneField.disabled=false;}
  if(details)details.innerHTML='<b>Titulaire : '+escapeHTML(data.recipient_name)+'</b><span>Opérateur : '+escapeHTML(data.provider)+'</span><span>Pays : '+escapeHTML(data.country_code)+'</span><small>Vous pouvez modifier l’opérateur et le numéro ci-dessous. Seul le nom du titulaire reste inchangé.</small>';
 }else{
  if(phoneField){phoneField.value='';phoneField.disabled=true;}
  if(details)details.textContent='Aucun compte enregistré. Ajoutez d’abord vos coordonnées dans la rubrique Banque.';
 }
}
async function savePayoutAccount(){
 const country=$('payout-country').value,name=$('payout-name').value.trim(),provider=$('payout-provider').value,phone=$('payout-phone').value.trim();
 const method=saspayMethods.find(x=>x.country===country&&x.provider===provider&&x.payout_enabled);
 if(!method){setMessage('payout-account-message','Cette méthode de retrait n’est pas confirmée sur votre compte SasPay.');return}
 if(name.length<3){setMessage('payout-account-message','Saisissez le nom complet du titulaire.');return}
 if(!/^[+0-9 ()-]{7,22}$/.test(phone)){setMessage('payout-account-message','Vérifiez le numéro Mobile Money.');return}
 const button=$('save-payout-account');button.disabled=true;
 try{
  const {data:{user}}=await client.auth.getUser();
  const {error}=await client.from('payout_accounts').upsert({user_id:user.id,country_code:country,recipient_name:name,provider,phone_number:phone,saspay_network:method.network,currency_code:method.currency||countryCurrency(country),updated_at:new Date().toISOString()},{onConflict:'user_id'});
  if(error)throw error;
  setMessage('payout-account-message','Coordonnées enregistrées. Les retraits restent soumis à la validation et à l’activation des versements SasPay.','success');await loadPayoutAccount();
 }catch(e){setMessage('payout-account-message',e.message||'Impossible d’enregistrer les coordonnées.')}
 finally{button.disabled=false}
}
async function loadWithdrawalHistory(){
 const {data:{user}}=await client.auth.getUser();if(!user)return;
 const {data,error}=await client.from('withdrawal_requests').select('id,amount,fee_amount,net_amount,status,provider,recipient_name,country_code,created_at,resolved_at,saspay_payout_id').eq('user_id',user.id).order('created_at',{ascending:false}).limit(20);
 if(error){console.error(error);return}
 const box=$('withdraw-history');
 if(box)box.innerHTML=(data||[]).map(x=>{
  const done=x.status==='approved',rejected=x.status==='rejected',pending=!done&&!rejected;
  const current=done||rejected?2:1;
  const step=(n,label)=>'<div class="withdraw-step '+(current>=n?'is-done':'')+(rejected&&n===2?' is-rejected':'')+'"><i>'+(current>=n?(rejected&&n===2?'!':'✓'):n)+'</i><span>'+label+'</span></div>';
  return '<article class="withdraw-timeline-card"><div class="withdraw-timeline-head"><b>'+escapeHTML(money(x.amount))+'</b><small>'+escapeHTML(new Date(x.created_at).toLocaleString('fr-FR'))+'</small></div><div class="withdraw-steps">'+step(0,'Demande envoyée')+step(1,'En attente de validation admin')+step(2,rejected?'Retrait refusé — montant remboursé':'Retrait approuvé')+'</div><p>Compte : '+escapeHTML(x.recipient_name||'Compte enregistré')+' · '+escapeHTML(x.provider||'')+'</p><p>Frais (10 %) : '+escapeHTML(money(x.fee_amount||0))+' · Net prévu : '+escapeHTML(money(x.net_amount??(Number(x.amount)-Number(x.fee_amount||0))))+'</p>'+(pending&&x.saspay_payout_id?'<button class="btn btn-ghost btn-block" onclick="verifyPayoutStatus(\''+escapeHTML(x.id)+'\')">Vérifier le statut du retrait</button>':'')+'</article>';
 }).join('')||'<div class="empty-state">Aucune demande enregistrée.</div>';
}
async function verifyPayoutStatus(requestId){
 try{
  const {data,error}=await client.functions.invoke('saspay-payments',{body:{action:'verify_payout',request_id:requestId}});
  if(error)throw error;if(data&&data.error)throw new Error(data.error);
  showToast(data.status==='SUCCESS'?'Retrait confirmé.':data.status==='FAILED'?'Retrait échoué. Le montant a été restitué.':'Retrait toujours en attente.');
  await loadDashboard();await loadWithdrawalHistory();
 }catch(e){showToast(e.message||'Vérification du retrait impossible.')}
}
async function loadTeam(){if(!client)return;const {data:summary,error}=await client.rpc('my_referral_summary');if(error){console.error(error);return}const x=summary?.[0]||{};if($('team-invited'))$('team-invited').textContent=x.invited_total||0;if($('team-active'))$('team-active').textContent=x.invited_with_deposit||0;if($('team-commissions'))$('team-commissions').textContent=money(x.commissions_total||0);const {data:members,error:memberError}=await client.rpc('my_referral_members');if(memberError){console.error(memberError);return}if($('referral-members'))$('referral-members').innerHTML=(members||[]).map(m=>'<div class="profile-line"><span>'+escapeHTML(m.member_label)+'</span><b>'+(m.first_deposit_completed_at?'Premier dépôt effectué':'En attente du premier dépôt')+'</b></div>').join('')||'Aucun filleul pour le moment.';const {data:{user}}=await client.auth.getUser();const {data:commissions}=await client.from('referral_commissions').select('amount,created_at').eq('user_id',user.id).order('created_at',{ascending:false}).limit(30);if($('commission-history'))$('commission-history').innerHTML=(commissions||[]).map(m=>'<div class="profile-line"><span>Prime de parrainage · '+escapeHTML(new Date(m.created_at).toLocaleDateString('fr-FR'))+'</span><b>'+escapeHTML(money(m.amount))+'</b></div>').join('')||'Aucune commission enregistrée.'}
async function copyTextToClipboard(value,label){
 if(!value||value==='—')return showToast('Votre '+label+' sera disponible après chargement du profil.');
 try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(value)}else{const field=document.createElement('textarea');field.value=value;field.setAttribute('readonly','');field.style.position='fixed';field.style.opacity='0';document.body.appendChild(field);field.select();const copied=document.execCommand('copy');field.remove();if(!copied)throw new Error('copy_failed')}
 showToast(label.charAt(0).toUpperCase()+label.slice(1)+' copié.');}
 catch(e){showToast('Impossible de copier automatiquement. Sélectionnez le lien et copiez-le manuellement.')}
}
async function copyReferral(){const value=$('my-referral-code')?.textContent||'';return copyTextToClipboard(value,'code de parrainage')}
async function copyReferralLink(){const value=$('my-referral-link')?.textContent||'';return copyTextToClipboard(value,'lien de parrainage')}
async function shareReferral(){const url=$('my-referral-link')?.textContent||'';if(!url||url==='—')return showToast('Votre lien sera disponible après chargement du profil.');if(navigator.share){try{await navigator.share({title:'Invitation NOVESTRA',text:'Rejoignez NOVESTRA pour profiter des avantages.',url})}catch(e){}}else{try{await navigator.clipboard.writeText(url);showToast('Lien d’invitation copié.')}catch(e){showToast(url)}}}
async function logout(){if(client)await client.auth.signOut();window.location.replace(window.location.pathname+'?signedout='+Date.now());}
document.addEventListener('DOMContentLoaded',async()=>{const params=new URLSearchParams(location.search);if(params.has('code')&&$('referral-code'))$('referral-code').value=params.get('code');if(!client){showPage('register');return}try{const {data:{session},error}=await client.auth.getSession();if(error)throw error;if(session){showPage('dashboard');loadDashboard().catch(e=>console.error('Chargement du profil NOVESTRA :',e));}else{showPage('register')}}catch(e){console.error('Restauration de la session NOVESTRA :',e);showPage('auth')}});

function showCommunityWelcome(){const m=$('community-welcome');if(m)m.classList.remove('hidden')}
function closeCommunityWelcome(){const m=$('community-welcome');if(m)m.classList.add('hidden')}
