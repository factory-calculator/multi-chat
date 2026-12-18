(function(){
  const cfg=window.MULTI_CHAT_CONFIG||{};
  const $=id=>document.getElementById(id);
  const clientReady=()=>cfg.SUPABASE_URL&&!cfg.SUPABASE_URL.includes("YOUR-PROJECT")&&cfg.SUPABASE_PUBLISHABLE_KEY&&!cfg.SUPABASE_PUBLISHABLE_KEY.includes("YOUR_")&&window.supabase;
  let db=null,user=null,profile=null,mode="login",activeRoom=null,rooms=[],poll=null,presencePoll=null,notificationPoll=null,notificationCursor=null,toastTimer=null;
  let notificationsEnabled=false;
  try{notificationsEnabled=window.localStorage.getItem("multi-chat-notifications")==="on";}catch(e){console.warn("通知設定を読み込めません",e);}
  const SITE_URL="https://factory-calculator.github.io/multi-chat/";
  const setMsg=(id,msg)=>$(id).textContent=msg||"";
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function authMode(next){mode=next;$("login-tab").classList.toggle("active",mode==="login");$("signup-tab").classList.toggle("active",mode==="signup");$("name-field").classList.toggle("hidden",mode!=="signup");$("auth-submit").textContent=mode==="login"?"ログイン":"アカウントを作成";$("forgot-password").classList.toggle("hidden",mode!=="login");setMsg("auth-message","");}
  async function start(){
    if(!clientReady()){setMsg("auth-message","SupabaseのProject URLとPublishable Keyを config.js に設定してください。");return;}
    db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_PUBLISHABLE_KEY);
    const {data:{session}}=await db.auth.getSession();
    if(session) await enter(session.user);
    db.auth.onAuthStateChange((_event,session)=>{if(session&&!user)enter(session.user);else if(!session){user=null;activeRoom=null;if(poll)clearInterval(poll);if(presencePoll)clearInterval(presencePoll);if(notificationPoll)clearInterval(notificationPoll);$("chat-view").classList.add("hidden");$("auth-view").classList.remove("hidden");}});
  }
  async function enter(u){
    user=u;const diag=document.getElementById("auth-diagnostic");if(diag)diag.textContent="認証状態: ログイン中 / User ID: "+u.id;const {data:p,error}=await db.from("profiles").select("*").eq("id",u.id).single();
    if(error){setMsg("auth-message","プロフィールを読み込めません。Supabaseのプロフィール設定を確認してください。");console.error(error);return;}
    profile=p;$("auth-view").classList.add("hidden");$("chat-view").classList.remove("hidden");$("my-name").textContent=p.display_name||p.username;await setMyPresence(true);await loadRooms();await refreshRoomPresence();notificationCursor=new Date().toISOString();updateNotificationButton();if(notificationPoll)clearInterval(notificationPoll);notificationPoll=setInterval(checkNewMessages,5000);if(presencePoll)clearInterval(presencePoll);presencePoll=setInterval(async()=>{await setMyPresence(true);await refreshRoomPresence();},25000);
  }
  $("login-tab").onclick=()=>authMode("login");$("signup-tab").onclick=()=>authMode("signup");
  $("auth-form").onsubmit=async e=>{e.preventDefault();if(!db){setMsg("auth-message","SupabaseのURL設定が必要です。");return;}setMsg("auth-message","処理中…");const email=$("email").value.trim(),password=$("password").value;
    if(mode==="login"){const {error}=await db.auth.signInWithPassword({email,password});setMsg("auth-message",error?error.message:"ログインしました。");}
    else{const displayName=$("display-name").value.trim();if(!displayName){setMsg("auth-message","表示名を入力してください。");return;}const {data,error}=await db.auth.signUp({email,password,options:{data:{display_name:displayName},emailRedirectTo:SITE_URL}});setMsg("auth-message",error?error.message:(data.session?"登録しました。":"確認メールを送信しました。メール内のリンクを開いてください。"));}
  };
  $("forgot-password").onclick=async()=>{if(!db)return;const email=$("email").value.trim();if(!email){setMsg("auth-message","先にメールアドレスを入力してください。");return;}const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:SITE_URL});setMsg("auth-message",error?error.message:"再設定メールを送信しました。");};
  $("logout").onclick=async()=>{await setMyPresence(false);await db.auth.signOut();};
  async function setMyPresence(online){if(!db||!user)return;const {error}=await db.from("user_presence").upsert({user_id:user.id,is_online:online,last_seen_at:new Date().toISOString()},{onConflict:"user_id"});if(error)console.error("プレゼンス更新エラー",error);}
  async function refreshRoomPresence(){
    if(!activeRoom||!user)return;
    const {data:members,error}=await db.from("conversation_members").select("user_id").eq("conversation_id",activeRoom.id);
    if(error){console.error(error);return;}
    const ids=(members||[]).map(x=>x.user_id).filter(id=>id!==user.id);
    if(!ids.length){$("room-presence").textContent="参加者なし";return;}
    const [{data:people},{data:states}]=await Promise.all([db.from("profiles").select("id,display_name,username").in("id",ids),db.from("user_presence").select("user_id,is_online,last_seen_at").in("user_id",ids)]);
    const map=Object.fromEntries((states||[]).map(x=>[x.user_id,x]));
    const now=Date.now();
    const labels=(people||[]).map(p=>{const x=map[p.id];const online=!!x?.is_online&&now-new Date(x.last_seen_at).getTime()<65000;return (p.display_name||p.username)+"："+(online?"オンライン":"オフライン");});
    const onlineCount=labels.filter(x=>x.endsWith("オンライン")).length;
    $("room-presence").textContent=activeRoom.kind==="group"?`オンライン ${onlineCount}人 / 参加者 ${ids.length}人`:labels[0];
  }
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)setMyPresence(true);});
  window.addEventListener("pagehide",()=>{if(db&&user){db.from("user_presence").upsert({user_id:user.id,is_online:false,last_seen_at:new Date().toISOString()},{onConflict:"user_id"});}});
  $("edit-name").onclick=async()=>{const name=prompt("新しい表示名",profile.display_name||"");if(!name?.trim())return;const {data,error}=await db.from("profiles").update({display_name:name.trim()}).eq("id",user.id).select().single();if(error)alert(error.message);else{profile=data;$("my-name").textContent=data.display_name;}};
  async function loadRooms(){
    const {data,error}=await db.from("conversation_members").select("conversation_id,conversations(id,kind,title,created_at,created_by)").eq("user_id",user.id);
    if(error){console.error(error);setMsg("auth-message",error.message);return;}
    rooms=(data||[]).map(x=>x.conversations).filter(Boolean);
    const {data:readRows}=await db.from("conversation_reads").select("conversation_id,last_read_at").eq("user_id",user.id);
    const readMap=Object.fromEntries((readRows||[]).map(x=>[x.conversation_id,x.last_read_at]));
    const unreadCounts=await Promise.all(rooms.map(async r=>{let q=db.from("messages").select("id",{count:"exact",head:true}).eq("conversation_id",r.id).neq("sender_id",user.id);if(readMap[r.id])q=q.gt("created_at",readMap[r.id]);const result=await q;return [r.id,result.error?0:(result.count||0)];}));
    const unreadMap=Object.fromEntries(unreadCounts);
    $("chat-list").innerHTML=rooms.map(r=>'<button class="chat-item '+(activeRoom?.id===r.id?'active':'')+'" data-id="'+r.id+'"><strong>'+esc(r.title||(r.kind==="group"?"グループチャット":"1対1チャット"))+'</strong><span>'+(r.kind==="group"?"グループ":"1対1")+(unreadMap[r.id]?' · 未読 '+unreadMap[r.id]:'')+'</span></button>').join("");
    document.querySelectorAll(".chat-item").forEach(b=>b.onclick=()=>openRoom(b.dataset.id));
  }
  async function openRoom(id){
    activeRoom=rooms.find(r=>r.id===id);if(!activeRoom)return;
    $("room-title").textContent=activeRoom.title||(activeRoom.kind==="group"?"グループチャット":"1対1チャット");
    $("manage-members").classList.toggle("hidden",activeRoom.kind!=="group");
    $("room-subtitle").textContent=activeRoom.kind==="group"?"グループチャット":"1対1チャット";$("room-presence").textContent="状態を確認中…";await refreshRoomPresence();
    $("message-input").disabled=false;$("send-button").disabled=false;$("attach-image").disabled=false;await loadMessages();if(poll)clearInterval(poll);poll=setInterval(loadMessages,4000);await loadRooms();
  }
  function updateNotificationButton(){
    const button=$("notification-setting");if(!button)return;
    button.textContent=notificationsEnabled?"通知：オン":"通知：オフ";
    button.setAttribute("aria-pressed",String(notificationsEnabled));
  }
  $("notification-setting").onclick=async()=>{
    if(!notificationsEnabled){
      if("Notification" in window && Notification.permission==="default"){
        try{await Notification.requestPermission();}catch(e){console.warn("通知許可を取得できません",e);}
      }
      notificationsEnabled=true;
      try{window.localStorage.setItem("multi-chat-notifications","on");}catch(e){console.warn("通知設定を保存できません",e);}
    }else{
      notificationsEnabled=false;
      try{window.localStorage.setItem("multi-chat-notifications","off");}catch(e){console.warn("通知設定を保存できません",e);}
    }
    updateNotificationButton();
    $("notification-help").textContent=("Notification" in window)
      ?(Notification.permission==="denied"?"ブラウザーの設定で通知がブロックされています。アプリ内通知は利用できます。":"新着メッセージを確認します。")
      :"このブラウザーではシステム通知に未対応です。アプリを開いている間は画面内でお知らせします。";
  };
  function showMessageToast(message,room,sender){
    if(!notificationsEnabled)return;
    const toast=$("message-toast");if(!toast)return;
    toast.textContent=(sender||"新しいメッセージ")+"："+(message.startsWith("__IMAGE__:")?"画像":message);
    toast.classList.add("visible");
    toast.onclick=()=>{toast.classList.remove("visible");if(room&&rooms.some(r=>r.id===room.id))openRoom(room.id);};
    if(toastTimer)clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>toast.classList.remove("visible"),6000);
  }
  async function checkNewMessages(){
    if(!db||!user||!notificationCursor||!rooms.length)return;
    const ids=rooms.map(r=>r.id);
    const {data,error}=await db.from("messages").select("id,conversation_id,sender_id,body,created_at").in("conversation_id",ids).neq("sender_id",user.id).gt("created_at",notificationCursor).order("created_at",{ascending:true}).limit(30);
    if(error){console.warn("通知確認エラー",error);return;}
    if(!data?.length)return;
    notificationCursor=data[data.length-1].created_at;
    const senderIds=[...new Set(data.map(m=>m.sender_id))];
    const {data:people}=await db.from("profiles").select("id,display_name,username").in("id",senderIds);
    const peopleMap=Object.fromEntries((people||[]).map(p=>[p.id,p]));
    for(const message of data){
      const room=rooms.find(r=>r.id===message.conversation_id);if(!room)continue;
      const sender=peopleMap[message.sender_id];const senderName=sender?.display_name||sender?.username||"新しいメッセージ";
      const roomName=room.title||(room.kind==="group"?"グループチャット":"1対1チャット");
      if(notificationsEnabled){
        showMessageToast(message.body,room,senderName);
        if("Notification" in window && Notification.permission==="granted" && (document.hidden||activeRoom?.id!==room.id)){
          const notice=new Notification(roomName,{body:senderName+"："+(message.body.startsWith("__IMAGE__:")?"画像が届きました":message.body.slice(0,100)),tag:"multi-chat-"+room.id});
          notice.onclick=()=>{window.focus();openRoom(room.id);notice.close();};
        }
      }
    }
  }
  async function openMembers(){
    if(!activeRoom||activeRoom.kind!=="group")return;
    const owner=activeRoom.created_by===user.id;
    $("member-dialog-title").textContent=(activeRoom.title||"グループ")+" のメンバー";
    $("add-member-form").classList.toggle("hidden",!owner);
    $("member-list").innerHTML='<p class="hint">読み込み中…</p>';
    $("member-dialog-message").textContent="";
    if(!$("member-dialog").open)$("member-dialog").showModal();
    const {data:rows,error}=await db.from("conversation_members").select("user_id,joined_at").eq("conversation_id",activeRoom.id).order("joined_at",{ascending:true});
    if(error){$("member-list").textContent="読み込み失敗: "+error.message;return;}
    const ids=(rows||[]).map(x=>x.user_id);
    const {data:people}=await db.from("profiles").select("id,username,display_name").in("id",ids);
    const byId=Object.fromEntries((people||[]).map(p=>[p.id,p]));
    $("member-list").innerHTML=(rows||[]).map(m=>{const p=byId[m.user_id]||{};const ownerMember=m.user_id===activeRoom.created_by;return '<div class="member-row"><div><strong>'+esc(p.display_name||p.username||"ユーザー")+'</strong><span>@'+esc(p.username||"")+(ownerMember?' · 管理者':"")+(m.user_id===user.id?' · あなた':"")+'</span></div>'+(owner&&!ownerMember?'<button type="button" class="member-remove" data-remove-member="'+m.user_id+'">削除</button>':"")+'</div>';}).join("");
    $("member-list").querySelectorAll("[data-remove-member]").forEach(b=>b.onclick=()=>removeGroupMember(b.dataset.removeMember));
  }
  async function removeGroupMember(memberId){
    if(!activeRoom||activeRoom.created_by!==user.id||memberId===activeRoom.created_by)return;
    if(!confirm("このメンバーをグループから削除しますか？"))return;
    const {error}=await db.from("conversation_members").delete().eq("conversation_id",activeRoom.id).eq("user_id",memberId);
    if(error){$("member-dialog-message").textContent=error.message;return;}
    await openMembers();await refreshRoomPresence();
  }
  $("manage-members").onclick=openMembers;
  $("close-member-dialog").onclick=()=>$("member-dialog").close();
  $("add-member-form").onsubmit=async e=>{
    e.preventDefault();if(!activeRoom||activeRoom.created_by!==user.id)return;
    const username=$("add-member-username").value.trim().replace(/^@/,"");if(!username)return;
    $("add-member-submit").disabled=true;
    const {data:person}=await db.from("profiles").select("id").eq("username",username).maybeSingle();
    if(!person){$("member-dialog-message").textContent="ユーザーが見つかりません。";$("add-member-submit").disabled=false;return;}
    const {data:existing}=await db.from("conversation_members").select("user_id").eq("conversation_id",activeRoom.id).eq("user_id",person.id).maybeSingle();
    if(existing){$("member-dialog-message").textContent="すでに参加しています。";$("add-member-submit").disabled=false;return;}
    const {error}=await db.from("conversation_members").insert({conversation_id:activeRoom.id,user_id:person.id,role:"member"});
    $("add-member-submit").disabled=false;
    if(error){$("member-dialog-message").textContent=error.message;return;}
    $("add-member-username").value="";$("member-dialog-message").textContent="追加しました。";await openMembers();await refreshRoomPresence();
  };
  async function markRoomRead(roomId){
    if(!roomId||!user)return;
    const {error}=await db.from("conversation_reads").upsert({conversation_id:roomId,user_id:user.id,last_read_at:new Date().toISOString()},{onConflict:"conversation_id,user_id"});
    if(error)console.error("既読更新エラー",error);
  }
  async function loadMessages(){
    if(!activeRoom)return;
    const roomId=activeRoom.id;
    const {data,error}=await db.from("messages").select("id,body,created_at,sender_id,updated_at").eq("conversation_id",roomId).order("created_at",{ascending:true}).limit(150);
    if(error){console.error(error);return;}
    const senderIds=[...new Set((data||[]).map(m=>m.sender_id))];
    const {data:senders}=senderIds.length?await db.from("profiles").select("id,display_name,username").in("id",senderIds):{data:[]};
    const byId=Object.fromEntries((senders||[]).map(p=>[p.id,p]));
    const imagePaths=(data||[]).filter(m=>m.body.startsWith("__IMAGE__:")).map(m=>m.body.slice(10));const signed=await Promise.all(imagePaths.map(async path=>{const {data:link}=await db.storage.from("chat-images").createSignedUrl(path,3600);return [path,link?.signedUrl||""];}));const imageUrlMap=Object.fromEntries(signed);const box=$("messages");box.innerHTML=(data||[]).map(m=>{const p=byId[m.sender_id]||{};const own=m.sender_id===user.id;const isImage=m.body.startsWith("__IMAGE__:");const path=isImage?m.body.slice(10):"";const imageUrl=isImage?imageUrlMap[path]:"";const content=isImage?(imageUrl?'<a class="chat-image-link" href="'+esc(imageUrl)+'" target="_blank" rel="noopener"><img class="chat-image" src="'+esc(imageUrl)+'" alt="送信された画像" loading="lazy"></a>':'<span class="image-unavailable">画像を読み込めません</span>'):esc(m.body);return '<div class="message-row '+(own?"mine":"")+(isImage?" image-message":"")+'"><div class="message-meta">'+esc(p.display_name||p.username||"ユーザー")+' · '+new Date(m.created_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})+(m.updated_at?" · 編集済み":"")+'</div><div class="bubble">'+content+'</div>'+(own?'<div class="message-tools"><button type="button" data-edit="'+m.id+'">編集</button><button type="button" data-delete="'+m.id+'">削除</button></div>':"")+'</div>';}).join("")||'<div class="empty-state">最初のメッセージを送ってみましょう。</div>';box.querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>editMessage(b.dataset.edit,data));box.querySelectorAll("[data-delete]").forEach(b=>b.onclick=()=>deleteMessage(b.dataset.delete));box.scrollTop=box.scrollHeight;
    await markRoomRead(roomId);await loadRooms();
  }
  async function editMessage(id,list){const m=list.find(x=>x.id===id);if(!m||m.sender_id!==user.id)return;if(m.body.startsWith("__IMAGE__:")){alert("画像メッセージは編集できません。削除して再送信してください。");return;}const next=prompt("メッセージを編集",m.body);if(next===null)return;if(!next.trim()){alert("空のメッセージにはできません。");return;}const {error}=await db.from("messages").update({body:next.trim(),updated_at:new Date().toISOString()}).eq("id",id).eq("sender_id",user.id);if(error){alert("編集できませんでした: "+error.message);return;}await loadMessages();}
  async function deleteMessage(id){if(!confirm("このメッセージを削除しますか？"))return;const {error}=await db.from("messages").delete().eq("id",id).eq("sender_id",user.id);if(error){alert("削除できませんでした: "+error.message);return;}await loadMessages();}
  $("message-form").onsubmit=async e=>{e.preventDefault();const body=$("message-input").value.trim();if(!body||!activeRoom)return;const {error}=await db.from("messages").insert({conversation_id:activeRoom.id,sender_id:user.id,body});if(error){alert(error.message);return;}$("message-input").value="";await loadMessages();};
  $("attach-image").onclick=()=>{if(!activeRoom){alert("先にチャットを選択してください。");return;}$("image-file").click();};
  $("image-file").onchange=async()=>{const file=$("image-file").files?.[0];$("image-file").value="";if(!file||!activeRoom)return;if(!["image/jpeg","image/png","image/webp","image/gif"].includes(file.type)){alert("JPEG、PNG、WebP、GIF形式の画像を選択してください。");return;}if(file.size>5*1024*1024){alert("画像は5MB以下にしてください。");return;}const roomId=activeRoom.id;const ext=({ "image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif"})[file.type];const path=roomId+"/"+user.id+"/"+crypto.randomUUID()+"."+ext;const button=$("attach-image");button.disabled=true;button.textContent="送信中…";try{const {error:uploadError}=await db.storage.from("chat-images").upload(path,file,{contentType:file.type,upsert:false});if(uploadError)throw uploadError;const {error:messageError}=await db.from("messages").insert({conversation_id:roomId,sender_id:user.id,body:"__IMAGE__:"+path});if(messageError){await db.storage.from("chat-images").remove([path]);throw messageError;}await loadMessages();}catch(error){alert("画像を送信できませんでした: "+error.message);}finally{button.disabled=!activeRoom;button.textContent="画像";}};
  let createGroup=false;
  function showCreate(group){createGroup=group;$("dialog-title").textContent=group?"グループを作成":"1対1チャットを作成";$("dialog-help").textContent=group?"グループに追加する相手のユーザー名を入力してください。":"相手のユーザー名を入力してください。";$("room-name-label").classList.toggle("hidden",!group);$("member-name").value="";$("room-name").value="";setMsg("dialog-message","");$("create-dialog").showModal();}
  $("new-direct").onclick=()=>showCreate(false);$("new-group").onclick=()=>showCreate(true);$("cancel-dialog").onclick=()=>$("create-dialog").close();
  $("create-form").onsubmit=async e=>{
    e.preventDefault();const target=$("member-name").value.trim().replace(/^@/,"");if(!target)return;setMsg("dialog-message","作成中…");
    const {data:person,error:findErr}=await db.from("profiles").select("id,username").eq("username",target).maybeSingle();
    if(findErr||!person){setMsg("dialog-message","そのユーザー名は見つかりませんでした。");return;}
    if(person.id===user.id){setMsg("dialog-message","自分自身は追加できません。");return;}
    const title=createGroup?$("room-name").value.trim():null;if(createGroup&&!title){setMsg("dialog-message","グループ名を入力してください。");return;}
    const {data:sessionData,error:sessionErr}=await db.auth.getSession();
    const {data:verifiedData,error:verifiedErr}=await db.auth.getUser();
    const sessionUserId=sessionData?.session?.user?.id||"なし";
    const verifiedUserId=verifiedData?.user?.id||"なし";
    const tokenPresent=!!sessionData?.session?.access_token;
    const {data:room,error}=await db.from("conversations").insert({kind:createGroup?"group":"direct",title,created_by:user.id}).select().single();
    if(error){
      console.error("Conversation insert diagnostic",{appUserId:user?.id,sessionUserId,verifiedUserId,tokenPresent,sessionError:sessionErr?.message,verifiedError:verifiedErr?.message,error});
      setMsg("dialog-message","作成失敗: "+error.message+" / code: "+(error.code||"なし")+" / app user: "+user?.id+" / session user: "+sessionUserId+" / verified user: "+verifiedUserId+" / token: "+(tokenPresent?"あり":"なし")+(error.details?" / details: "+error.details:"")+(error.hint?" / hint: "+error.hint:""));
      return;
    }
    const members=[{conversation_id:room.id,user_id:user.id,role:"owner"},{conversation_id:room.id,user_id:person.id,role:"member"}];
    const {error:memberErr}=await db.from("conversation_members").insert(members);
    if(memberErr){setMsg("dialog-message",memberErr.message);return;}
    $("create-dialog").close();await loadRooms();await openRoom(room.id);
  };
  start().catch(e=>{console.error(e);setMsg("auth-message",e.message);});
})();