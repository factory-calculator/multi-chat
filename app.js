(function(){
  const cfg=window.MULTI_CHAT_CONFIG||{};
  const $=id=>document.getElementById(id);
  const clientReady=()=>cfg.SUPABASE_URL&&!cfg.SUPABASE_URL.includes("YOUR-PROJECT")&&cfg.SUPABASE_PUBLISHABLE_KEY&&window.supabase;
  let db=null,user=null,profile=null,mode="login",activeRoom=null,rooms=[],poll=null;
  const setMsg=(id,msg)=>$(id).textContent=msg||"";
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function authMode(next){mode=next;$("login-tab").classList.toggle("active",mode==="login");$("signup-tab").classList.toggle("active",mode==="signup");$("name-field").classList.toggle("hidden",mode!=="signup");$("auth-submit").textContent=mode==="login"?"ログイン":"アカウントを作成";$("forgot-password").classList.toggle("hidden",mode!=="login");setMsg("auth-message","");}
  async function start(){
    if(!clientReady()){setMsg("auth-message","SupabaseのProject URLを config.js に設定すると利用できます。");return;}
    db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_PUBLISHABLE_KEY);
    const {data:{session}}=await db.auth.getSession();
    if(session) await enter(session.user);
    db.auth.onAuthStateChange((_event,session)=>{if(session&&!user)enter(session.user);else if(!session){user=null;$("chat-view").classList.add("hidden");$("auth-view").classList.remove("hidden");}});
  }
  async function enter(u){
    user=u;const {data:p,error}=await db.from("profiles").select("*").eq("id",u.id).single();
    if(error){setMsg("auth-message","プロフィールを読み込めません。Supabaseで schema.sql を実行してください。");return;}
    profile=p;$("auth-view").classList.add("hidden");$("chat-view").classList.remove("hidden");$("my-name").textContent=p.display_name||p.username;await loadRooms();
  }
  $("login-tab").onclick=()=>authMode("login");$("signup-tab").onclick=()=>authMode("signup");
  $("auth-form").onsubmit=async e=>{e.preventDefault();if(!db){setMsg("auth-message","SupabaseのURL設定が必要です。");return;}setMsg("auth-message","処理中…");const email=$("email").value.trim(),password=$("password").value;
    if(mode==="login"){const {error}=await db.auth.signInWithPassword({email,password});setMsg("auth-message",error?error.message:"ログインしました。");}
    else{const username=$("display-name").value.trim();if(!username){setMsg("auth-message","表示名を入力してください。");return;}const {data,error}=await db.auth.signUp({email,password,options:{data:{display_name:username}}});setMsg("auth-message",error?error.message:(data.session?"登録しました。":"確認メールを送信しました。メール内のリンクを開いてください。"));}
  };
  $("forgot-password").onclick=async()=>{if(!db)return;const email=$("email").value.trim();if(!email){setMsg("auth-message","先にメールアドレスを入力してください。");return;}const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:location.href});setMsg("auth-message",error?error.message:"再設定メールを送信しました。");};
  $("logout").onclick=()=>db.auth.signOut();
  $("edit-name").onclick=async()=>{const name=prompt("新しい表示名",profile.display_name||"");if(!name?.trim())return;const {data,error}=await db.from("profiles").update({display_name:name.trim()}).eq("id",user.id).select().single();if(error)alert(error.message);else{profile=data;$("my-name").textContent=data.display_name;}};
  async function loadRooms(){const {data,error}=await db.from("chat_members").select("chat_id,chats(id,name,is_group,created_at)").eq("user_id",user.id);if(error){console.error(error);return;}rooms=(data||[]).map(x=>x.chats).filter(Boolean);$("chat-list").innerHTML=rooms.map(r=>'<button class="chat-item '+(activeRoom?.id===r.id?'active':'')+'" data-id="'+r.id+'"><strong>'+esc(r.name||"1対1チャット")+'</strong><span>'+(r.is_group?"グループ":"1対1")+'</span></button>').join("");document.querySelectorAll(".chat-item").forEach(b=>b.onclick=()=>openRoom(b.dataset.id));}
  async function openRoom(id){activeRoom=rooms.find(r=>r.id===id);if(!activeRoom)return;$("room-title").textContent=activeRoom.name||"1対1チャット";$("room-subtitle").textContent=activeRoom.is_group?"グループチャット":"1対1チャット";$("message-input").disabled=false;$("send-button").disabled=false;await loadMessages();if(poll)clearInterval(poll);poll=setInterval(loadMessages,4000);await loadRooms();}
  async function loadMessages(){if(!activeRoom)return;const {data,error}=await db.from("messages").select("id,body,created_at,user_id,profiles(display_name,username)").eq("chat_id",activeRoom.id).order("created_at",{ascending:true}).limit(150);if(error){console.error(error);return;}const box=$("messages");box.innerHTML=(data||[]).map(m=>'<div class="message-row '+(m.user_id===user.id?"mine":"")+'"><div class="message-meta">'+esc(m.profiles?.display_name||m.profiles?.username||"ユーザー")+' · '+new Date(m.created_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})+'</div><div class="bubble">'+esc(m.body)+'</div></div>').join("")||'<div class="empty-state">最初のメッセージを送ってみましょう。</div>';box.scrollTop=box.scrollHeight;}
  $("message-form").onsubmit=async e=>{e.preventDefault();const body=$("message-input").value.trim();if(!body||!activeRoom)return;const {error}=await db.from("messages").insert({chat_id:activeRoom.id,user_id:user.id,body});if(error){alert(error.message);return;}$("message-input").value="";await loadMessages();};
  let createGroup=false;
  function showCreate(group){createGroup=group;$("dialog-title").textContent=group?"グループを作成":"1対1チャットを作成";$("dialog-help").textContent=group?"グループに追加する相手のユーザー名を入力してください。":"相手のユーザー名を入力してください。";$("room-name-label").classList.toggle("hidden",!group);$("member-name").value="";$("room-name").value="";setMsg("dialog-message","");$("create-dialog").showModal();}
  $("new-direct").onclick=()=>showCreate(false);$("new-group").onclick=()=>showCreate(true);$("cancel-dialog").onclick=()=>$("create-dialog").close();
  $("create-form").onsubmit=async e=>{e.preventDefault();const target=$("member-name").value.trim().replace(/^@/,"");if(!target)return;setMsg("dialog-message","作成中…");const {data:person,error:findErr}=await db.from("profiles").select("id,username").eq("username",target).maybeSingle();if(findErr||!person){setMsg("dialog-message","そのユーザー名は見つかりませんでした。");return;}if(person.id===user.id){setMsg("dialog-message","自分自身は追加できません。");return;}
    const roomName=createGroup?$("room-name").value.trim():"";if(createGroup&&!roomName){setMsg("dialog-message","グループ名を入力してください。");return;}
    const {data:room,error}=await db.from("chats").insert({name:createGroup?roomName:null,is_group:createGroup,created_by:user.id}).select().single();if(error){setMsg("dialog-message",error.message);return;}
    const members=[{chat_id:room.id,user_id:user.id},{chat_id:room.id,user_id:person.id}];const {error:memberErr}=await db.from("chat_members").insert(members);if(memberErr){setMsg("dialog-message",memberErr.message);return;}
    $("create-dialog").close();await loadRooms();await openRoom(room.id);
  };
  start().catch(e=>{console.error(e);setMsg("auth-message",e.message);});
})();