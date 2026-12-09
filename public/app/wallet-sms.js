/* Sender allowlist and local SMS history. No remote service reads these messages. */
(function () {
    'use strict';
    const E=WalletEngine,$=id=>document.getElementById(id);
    const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const opt=(v,t,selected=false)=>`<option value="${esc(v)}"${selected?' selected':''}>${esc(t)}</option>`;
    const reasons={manual_mode:'အော်တို ပိတ်ထားချိန် ဝင်လာသောစာ',unmapped_account:'အကောင့်ချိတ်ဆက်မှု စစ်ပါ',ambiguous_rule:'နံပါတ်တစ်ခုကို အကောင့်အများနှင့် ချိတ်ထားသည်',inactive_account:'အကောင့် ပိတ်ထားသည်',currency_mismatch:'ငွေကြေးနှင့် အကောင့် မကိုက်ပါ',cancellation:'ပယ်ဖျက်/ပြန်အမ်းငွေ',transfer:'ငွေလွှဲ/ကတ်ကြွေးဆပ်မှု ဖြစ်နိုင်သည်',missing_bank_time:'ဘဏ်၏ ရက်စွဲ/အချိန် မဖတ်နိုင်ပါ',unclear_amount:'ငွေပမာဏ မသေချာပါ',unclear_type:'ငွေဝင်/ထွက် မသေချာပါ',possible_duplicate:'ထပ်နေသော SMS ဖြစ်နိုင်သည်',existing_entry:'ပမာဏတူ စာရင်းရှိပြီးသား',allocated_funds:'သတ်မှတ်ရန်ပုံငွေနှင့် လက်ကျန်ကို စစ်ပါ',duplicate_transaction:'တူညီသော ငွေလှုပ်ရှားမှု ထပ်ဝင်လာသည်',deleted_transaction:'မူလစာရင်းကို ဖျက်ထားပြီးဖြစ်သည်',not_transaction:'ငွေလှုပ်ရှားမှု မဟုတ်ပါ'};
    const modal=document.createElement('div');modal.id='smsAutoModal';modal.className='modal';modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-labelledby','smsAutoTitle');
    modal.innerHTML='<div class="modal-content"><div class="tool-header"><h3 id="smsAutoTitle">SMS အော်တို</h3><button class="tool-close" type="button" data-sms-action="close" aria-label="ပိတ်ရန်">×</button></div><div class="sms-tabs"><button type="button" data-sms-action="settings">သတ်မှတ်ရန်</button><button type="button" data-sms-action="history">မှတ်တမ်း</button></div><div id="smsAutoBody"></div></div>';
    document.body.appendChild(modal);
    const settingsButton=document.createElement('button');settingsButton.id='smsAutoSettingsButton';settingsButton.className='data-btn';settingsButton.textContent='SMS အော်တို';settingsButton.onclick=()=>open();$('settingsTabContentGeneral').prepend(settingsButton);
    let tab='settings',filter='all',limit=30,lastFocus;
    const d=()=>buildWalletData();
    function save(data){data.smsAutoSettings.updatedAt=Math.max(Date.now(),data.smsAutoSettings.updatedAt+1);WalletApp.commit(data);}
    function open(next='settings') {
        lastFocus=document.activeElement;tab=next;limit=30;
        $('dataModal').style.display='none';$('walletToolsModal').style.display='none';
        modal.style.display='flex';render();modal.querySelector('.tool-close').focus();
    }
    function close(){modal.style.display='none';if(lastFocus&&lastFocus.isConnected)lastFocus.focus();}
    function render(){
        modal.querySelectorAll('.sms-tabs button').forEach(b=>{const active=b.dataset.smsAction===tab;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
        if(tab==='history')return history();
        const data=d(),s=data.smsAutoSettings,byId=id=>data.accountRegistry.find(a=>a.id===id),active=data.accountRegistry.filter(a=>!a.archived);
        const senders=[...new Set(data.smsInbox.map(s=>E.normalizeSmsSender(s.sender)).filter(E.validSmsSender))];
        $('smsAutoBody').innerHTML=`<label class="sms-switch"><span><b>အလိုအလျောက် စာရင်းသွင်းရန်</b><small>${s.enabled?'ရွေးထားသော နံပါတ်မှ SMS များသာ ဖတ်မည်':'လက်ရှိ ပိတ်ထားသည်'}</small></span><input id="smsAutoEnabled" type="checkbox" ${s.enabled?'checked':''}></label>
        <div class="sms-rule-list">${s.rules.map(r=>`<div class="sms-rule"><div><b>${esc(r.sender)}</b><small>${esc(byId(r.accountId)?.name||'အကောင့် မရှိတော့ပါ')} · ${r.mode==='inc'?'ငွေဝင်':r.mode==='exp'?'ငွေထွက်':'ငွေဝင်/ထွက်'}${r.token?' · '+esc(r.token):''}${!r.enabled?' · ခေတ္တပိတ်ထားသည်':''}</small></div><button type="button" data-sms-action="edit" data-id="${esc(r.id)}">ပြင်ရန်</button></div>`).join('')||'<p class="sms-muted">နံပါတ်နှင့် အကောင့် အရင်ချိတ်ပါ။</p>'}</div>
        <button class="data-btn" type="button" data-sms-action="add" ${active.length?'':'disabled'}>+ နံပါတ် ချိတ်ရန်</button>
        <details class="help-fold"><summary>အသုံးပြုနည်း ⌄</summary><p>ဘဏ် SMS ပို့သည့် နံပါတ်အတိအကျကို ထည့်ပြီး စာရင်းဝင်စေလိုသော အကောင့်ကို ရွေးပါ။ ဖုန်း၏ SMS ခွင့်ပြုချက်လည်း ဖွင့်ထားရပါမည်။</p><p>သေချာသော ငွေဝင်/ငွေထွက်ကို တန်းသွင်းမည်။ ထပ်ဝင်သောစာကို တစ်ကြိမ်သာ တွက်မည်။ မသေချာသောစာ၊ ငွေလွှဲမှုနှင့် ပြန်အမ်းငွေကို စစ်ဆေးရန် ချန်ထားမည်။</p><p>အော်တိုဖွင့်ပြီးနောက် ဝင်လာသော SMS အသစ်များအတွက်သာ အကျုံးဝင်သည်။ ပိတ်ထားလျှင် အရင်လို စစ်ဆေးပြီး ထည့်နိုင်သည်။ SMS မူရင်းကို ဖုန်းထဲတွင် သိမ်းထားပြီး App backup ထဲ ပါဝင်သည်။</p></details>
        ${senders.length?`<small class="sms-muted">မှတ်တမ်းရှိ နံပါတ်များ: ${senders.map(esc).join('၊ ')}</small>`:''}`;
        $('smsAutoEnabled').onchange=()=>{
            const data=d(),enabled=$('smsAutoEnabled').checked;
            if(enabled&&!data.smsAutoSettings.rules.some(r=>r.enabled&&active.some(a=>a.id===r.accountId))){$('smsAutoEnabled').checked=false;return showToast('နံပါတ်နှင့် အသုံးပြုနေသော အကောင့် အရင်ချိတ်ပါ');}
            data.smsAutoSettings.enabled=enabled;save(data);render();
        };
    }
    function form(id){
        const data=d(),r=data.smsAutoSettings.rules.find(r=>r.id===id),accounts=data.accountRegistry.filter(a=>!a.archived||a.id===r?.accountId);
        const senders=[...new Set(data.smsInbox.map(s=>E.normalizeSmsSender(s.sender)).filter(E.validSmsSender))];
        $('smsAutoBody').innerHTML=`<h4>${r?'ချိတ်ဆက်မှု ပြင်ရန်':'နံပါတ် အသစ်'}</h4><form id="smsRuleForm" class="sms-form"><label for="smsRuleSender">SMS ပို့သည့် နံပါတ် / ဘဏ်အမည်</label><input id="smsRuleSender" autocomplete="off" maxlength="40" required list="smsKnownSenders" value="${esc(r?.sender||'')}" placeholder="SMS ထဲက ပို့သူနံပါတ် အတိအကျ"><datalist id="smsKnownSenders">${senders.map(s=>opt(s,s)).join('')}</datalist><label for="smsRuleAccount">စာရင်းဝင်မည့် အကောင့်</label><select id="smsRuleAccount" required>${opt('','အကောင့် ရွေးပါ')}${accounts.map(a=>opt(a.id,a.name+' · '+a.currency,a.id===r?.accountId)).join('')}</select><label for="smsRuleMode">အလိုအလျောက် ထည့်ရန်</label><select id="smsRuleMode">${[['both','ငွေဝင်နှင့် ငွေထွက်'],['exp','ငွေထွက်သာ'],['inc','ငွေဝင်သာ']].map(([v,t])=>opt(v,t,v===(r?.mode||'both'))).join('')}</select><details class="help-fold" ${r?.token?'open':''}><summary>နံပါတ်တစ်ခုမှ အကောင့်များစွာရှိလျှင် ⌄</summary><label for="smsRuleToken">SMS ထဲပါ အကောင့်/ကတ် နံပါတ်အဆုံး (ရွေးချယ်နိုင်)</label><input id="smsRuleToken" maxlength="24" value="${esc(r?.token||'')}" placeholder="ဥပမာ 1234 သို့မဟုတ် 12**1234"><small>SMS ထဲတွင် အကောင့်/ကတ်ဟု ဖော်ပြထားသော နံပါတ်နှင့်သာ တိုက်စစ်မည်။</small></details><label class="sms-rule-enabled"><input id="smsRuleEnabled" type="checkbox" ${!r||r.enabled?'checked':''}> ဤချိတ်ဆက်မှု အသုံးပြုရန်</label><p id="smsRuleError" role="alert"></p><button type="submit" class="data-btn primary-btn">သိမ်းဆည်းရန်</button><button type="button" class="data-btn" data-sms-action="settings">နောက်သို့</button>${r?`<button type="button" class="data-btn text-exp" data-sms-action="remove" data-id="${esc(r.id)}">ချိတ်ဆက်မှု ဖယ်ရန်</button>`:''}</form>`;
        $('smsRuleForm').onsubmit=event=>{event.preventDefault();try{
            const data=d(),sender=E.normalizeSmsSender($('smsRuleSender').value),accountId=$('smsRuleAccount').value,token=$('smsRuleToken').value.trim().toUpperCase();
            if(!E.validSmsSender(sender))throw Error('SMS ပို့သူ နံပါတ်/အမည် အတိအကျ ဖြည့်ပါ');
            if(!accountId)throw Error('အကောင့် ရွေးပါ');
            if(token&&!/^[0-9*X-]{2,24}$/.test(token))throw Error('အကောင့်/ကတ်နံပါတ်ကို ပြန်စစ်ပါ');
            if(data.smsAutoSettings.rules.some(x=>x.id!==id&&x.sender===sender&&x.accountId===accountId&&x.token===token))throw Error('ဤချိတ်ဆက်မှု ရှိပြီးသားပါ');
            const next={id:r?.id||'sms_rule_'+E.uid(),sender,accountId,mode:$('smsRuleMode').value,token,enabled:$('smsRuleEnabled').checked};
            data.smsAutoSettings.rules=r?data.smsAutoSettings.rules.map(x=>x.id===id?next:x):[...data.smsAutoSettings.rules,next];
            if(!data.smsAutoSettings.rules.some(r=>r.enabled))data.smsAutoSettings.enabled=false;
            save(data);tab='settings';render();showToast('ချိတ်ဆက်မှု သိမ်းပြီးပါပြီ');
        }catch(e){$('smsRuleError').textContent=e.message;}};
        $('smsRuleSender').focus();
    }
    function history(){
        const data=d(),labels={accepted:'အော်တိုသွင်းပြီး',matched:'စာရင်းနှင့် ချိတ်ပြီး',duplicate:'ထပ်ဝင်စာ',pending:'စစ်ဆေးရန်',ignored:'မထည့်ထား'};
        const list=[...data.smsInbox].reverse().filter(s=>filter==='all'||(filter==='accepted'?['accepted','matched'].includes(s.status):s.status===filter));
        $('smsAutoBody').innerHTML=`<label class="sms-filter" for="smsHistoryFilter">SMS မှတ်တမ်း <select id="smsHistoryFilter">${[['all','အားလုံး'],['accepted','သွင်းပြီး'],['duplicate','ထပ်ဝင်စာ'],['pending','စစ်ဆေးရန်'],['ignored','မထည့်ထား']].map(([v,t])=>opt(v,t,v===filter)).join('')}</select></label><small class="sms-muted">${list.length} စောင်</small>${list.slice(0,limit).map(s=>{
            const e=data.entries.find(e=>String(e.id)===String(s.entryId)),label=s.status==='accepted'&&!s.auto?'စစ်ပြီး သွင်းထား':labels[s.status]||s.status;
            return `<article class="sms-history-row"><div class="sms-history-heading"><b>${esc(s.amount?.toLocaleString())} <small>${esc(s.currency)}</small></b><span class="sms-status sms-status-${esc(s.status)}">${esc(label)}</span></div><p>${esc(s.note||s.bankName||'SMS')}</p><small class="sms-muted">${esc(s.eventTime?.replace('T',' ')||s.dateStr)} · ${esc(s.sender)}${s.account?' · '+esc(s.account):''}</small>${s.reviewReason?`<p class="sms-reason">${esc(reasons[s.reviewReason]||'စစ်ဆေးရန် လိုအပ်သည်')}</p>`:''}<details class="help-fold"><summary>မူရင်း SMS ⌄</summary><pre>${esc(s.rawOriginal||s.raw)}</pre></details>${e?`<button type="button" class="data-btn" data-sms-action="entry" data-id="${esc(e.id)}">မူလစာရင်း ကြည့်ရန်</button>`:''}${s.status==='pending'?'<button type="button" class="data-btn" data-sms-action="review">စစ်ဆေးရန် ဖွင့်ပါ</button>':''}${s.status==='duplicate'?`<button type="button" class="data-btn" data-sms-action="separate" data-id="${esc(s.id)}">သီးခြားသုံးငွေ ဖြစ်ပါက ထည့်ရန်</button>`:''}</article>`;
        }).join('')||'<div class="empty-state">SMS မှတ်တမ်း မရှိသေးပါ။</div>'}${list.length>limit?'<button class="data-btn" type="button" data-sms-action="more">ထပ်ကြည့်ရန်</button>':''}`;
        $('smsHistoryFilter').onchange=()=>{filter=$('smsHistoryFilter').value;limit=30;history();};
    }
    modal.addEventListener('click',async event=>{
        const el=event.target.closest('[data-sms-action]');if(!el)return;
        const action=el.dataset.smsAction,id=el.dataset.id;
        try{
            if(action==='close')return close();
            if(action==='settings'||action==='history'){tab=action;limit=30;return render();}
            if(action==='add'||action==='edit')return form(id);
            if(action==='remove'){const data=d();data.smsAutoSettings.rules=data.smsAutoSettings.rules.filter(r=>r.id!==id);if(!data.smsAutoSettings.rules.some(r=>r.enabled))data.smsAutoSettings.enabled=false;save(data);return render();}
            if(action==='more'){limit+=30;return history();}
            if(action==='entry'){close();switchMainTab('home',document.querySelector('.nav-item'));return startEdit(id);}
            if(action==='review'){close();return WalletApp.openWalletTools('sms');}
            if(action==='separate'){
                modal.style.display='none';
                if(!await showCustomConfirm('သီးခြားစာရင်း ထည့်ရန်','ဤစာသည် မူလစာရင်းနှင့် ထပ်နေသော SMS အဖြစ် သတ်မှတ်ထားသည်။ တကယ်သီးခြား ငွေသုံးထားမှ စာရင်းအသစ် ထည့်ပါ။','📝')){modal.style.display='flex';el.focus();return;}
                close();const button=document.createElement('button');button.dataset.walletAction='sms';button.dataset.id=id;button.hidden=true;document.body.appendChild(button);button.click();button.remove();
            }
        }catch(e){showToast(e.message);}
    });
    modal.addEventListener('keydown',event=>{
        if(event.key==='Escape')close();
        if(event.key==='Tab'){
            const focusable=[...modal.querySelectorAll('button,input,select,summary')].filter(el=>!el.disabled&&el.getClientRects().length),first=focusable[0],last=focusable.at(-1);
            if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
        }
    });
    const update=updateUI;updateUI=function(){update();if(modal.style.display==='flex'&&tab==='history')history();};
    window.WalletSms={open};
})();
