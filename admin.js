(() => {
  const $ = id => document.getElementById(id);
  const money = n => Number(n || 0).toLocaleString('fr-FR') + ' FCFA';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const client = window.supabase.createClient(window.NOVESTRA_SUPABASE_URL, window.NOVESTRA_SUPABASE_KEY);
  let rows = [];
  function message(id, value, good=false){ const el=$(id); if(el){el.textContent=value;el.style.color=good?'#087f60':'#a33';} }
  function dailyPreview(){const days=Number($('duration').value),total=Number($('total').value);$('daily').value=days>0&&total>=0?Math.floor(total/days):'';}
  $('duration').addEventListener('input',dailyPreview);$('total').addEventListener('input',dailyPreview);
  async function verifyAdmin(){
    const {data,error}=await client.rpc('is_novestra_admin');
    if(error||data!==true)throw new Error('Ce compte ne possède pas les droits administrateur.');
    $('login-panel').classList.add('hidden');$('dashboard').classList.remove('hidden');$('logout').classList.remove('hidden');
    await loadDashboard();
  }
  $('login-form').addEventListener('submit',async e=>{
    e.preventDefault();$('login-button').disabled=true;message('login-message','Vérification du compte…');
    try{
      const raw=$('phone').value.replace(/\D/g,'');if(raw.length<8||raw.length>12)throw new Error('Saisissez le numéro de téléphone complet.');
      const phone='+228'+(raw.startsWith('228')?raw.slice(3):raw);
      const {error}=await client.auth.signInWithPassword({phone,password:$('password').value});if(error)throw error;
      await verifyAdmin();message('login-message','Connexion administrateur réussie.',true);
    }catch(err){await client.auth.signOut();message('login-message',err.message||'Connexion impossible.');}
    finally{$('login-button').disabled=false;}
  });
  $('logout').addEventListener('click',async()=>{await client.auth.signOut();location.reload();});
  async function loadDashboard(){
    const [stats,projects]=await Promise.all([client.rpc('admin_dashboard_summary'),client.rpc('admin_list_projects')]);
    if(stats.error)throw stats.error;
    const x=stats.data||{};
    const metrics=[['Utilisateurs',x.users],['Dépôts en attente',x.deposits_pending],['Dépôts approuvés',x.deposits_approved],['Retraits en attente',x.withdrawals_pending],['Retraits approuvés',x.withdrawals_approved],['Projets',x.projects],['Investissements',x.investments],['Montant investi',money(x.invested_amount)],['Gains versés',money(x.paid_gains)]];
    $('stats').innerHTML=metrics.map(([k,v])=>'<article class="metric"><small>'+esc(k)+'</small><strong>'+esc(v??0)+'</strong></article>').join('');
    if(projects.error)throw projects.error;rows=projects.data||[];renderProjects();
  }
  function renderProjects(){
    $('projects').innerHTML=rows.length?rows.map(p=>'<article class="admin-project"><div><b>'+esc(p.name)+'</b><div class="muted">'+esc(p.category)+' · '+esc(money(p.price))+' · '+esc(p.duration_days)+' jours · Gain total '+esc(money(p.total_return))+' · '+esc(p.publication_status||'draft')+'</div></div><button class="admin-btn secondary" data-edit="'+Number(p.id)+'">Modifier</button></article>').join(''):'<p class="muted">Aucun projet enregistré.</p>';
    $('projects').querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>editProject(Number(b.dataset.edit))));
  }
  function editProject(id){
    const p=rows.find(x=>Number(x.id)===id);if(!p)return;
    $('project-id').value=p.id;$('name').value=p.name||'';$('category').value=p.category||'energie';$('description').value=p.description||'';$('price').value=p.price||'';$('duration').value=p.duration_days||'';$('total').value=p.total_return||'';$('image-url').value=p.image_url||'';$('status').value=p.publication_status||'draft';dailyPreview();$('form-title').textContent='Modifier le projet';window.scrollTo({top:0,behavior:'smooth'});
  }
  function resetForm(){$('project-form').reset();$('project-id').value='';$('form-title').textContent='Publier un projet';$('daily').value='';message('project-message','');}
  $('reset-form').addEventListener('click',resetForm);
  $('project-form').addEventListener('submit',async e=>{
    e.preventDefault();const b=$('save-project');b.disabled=true;message('project-message','Enregistrement sécurisé du projet…');
    try{
      const {data:isAdmin,error:checkError}=await client.rpc('is_novestra_admin');if(checkError||isAdmin!==true)throw new Error('Accès administrateur refusé.');
      const name=$('name').value.trim(),price=Number($('price').value),days=Number($('duration').value),total=Number($('total').value);
      if(!name||!Number.isSafeInteger(price)||price<1||!Number.isSafeInteger(days)||days<1||!Number.isSafeInteger(total)||total<0)throw new Error('Vérifiez le montant, la durée et le gain total du projet.');
      let imageUrl=$('image-url').value.trim();const file=$('image-file').files?.[0];
      if(file){
        if(file.size>10*1024*1024)throw new Error('Image trop volumineuse : maximum 10 Mo.');
        if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Format accepté : JPEG, PNG ou WebP.');
        const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,'-');const path=crypto.randomUUID()+'-'+safe;
        const {error:uploadError}=await client.storage.from('novestra-projects').upload(path,file,{upsert:false,contentType:file.type});if(uploadError)throw uploadError;
        imageUrl=client.storage.from('novestra-projects').getPublicUrl(path).data.publicUrl;
      }
      const {data,error}=await client.rpc('admin_save_project',{p_id:$('project-id').value?Number($('project-id').value):null,p_name:name,p_description:$('description').value.trim(),p_category:$('category').value,p_price:price,p_duration_days:days,p_total_return:total,p_image_url:imageUrl,p_status:$('status').value});
      if(error)throw error;resetForm();message('project-message','Projet enregistré avec succès (#'+data+').',true);await loadDashboard();
    }catch(err){message('project-message',err.message||'Impossible d’enregistrer le projet.');}
    finally{b.disabled=false;}
  });
  client.auth.getSession().then(async({data,error})=>{if(error||!data.session)return;try{await verifyAdmin();}catch(e){await client.auth.signOut();message('login-message',e.message);}});
})();