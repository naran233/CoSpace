const app = getApp();

function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function inline(s){
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')
    .replace(/`([^`]+)`/g,'<code style="background:#eef1f6;padding:2rpx 8rpx;border-radius:6rpx">$1</code>')
    .replace(/\*(.+?)\*/g,'<em>$1</em>');
}
/* 轻量 Markdown → rich-text HTML（标题/列表/引用/代码块/待办） */
function renderMarkdown(md){
  const lines = String(md || '').split('\n');
  const out = []; let inCode = false, listType = '';
  const closeList = () => { if(listType){ out.push('</' + listType + '>'); listType = ''; } };
  lines.forEach(line => {
    if(/^```/.test(line)){ closeList(); inCode = !inCode; out.push(inCode ? '<pre style="background:#1f2733;color:#e8edf5;padding:16rpx;border-radius:12rpx;white-space:pre-wrap">' : '</pre>'); return; }
    if(inCode){ out.push(esc(line) + '\n'); return; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if(h){ closeList(); const size = [36,32,29,27,26,25][h[1].length-1]; out.push('<div style="font-size:'+size+'rpx;font-weight:600;margin:18rpx 0 10rpx;color:#1f2733">'+inline(h[2])+'</div>'); return; }
    if(/^\s*[-*]\s+\[[ xX]\]\s+/.test(line)){
      if(listType !== 'div'){ closeList(); listType = 'div'; }
      const done = /\[[xX]\]/.test(line), text = line.replace(/^\s*[-*]\s+\[[ xX]\]\s+/,'');
      out.push('<div style="margin:8rpx 0">'+ (done?'☑':'☐') +' '+inline(text)+'</div>'); return;
    }
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    if(ul){ if(listType !== 'ul'){ closeList(); out.push('<ul style="margin:12rpx 0;padding-left:40rpx">'); listType='ul'; } out.push('<li style="margin:6rpx 0">'+inline(ul[1])+'</li>'); return; }
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if(ol){ if(listType !== 'ol'){ closeList(); out.push('<ol style="margin:12rpx 0;padding-left:40rpx">'); listType='ol'; } out.push('<li style="margin:6rpx 0">'+inline(ol[1])+'</li>'); return; }
    if(/^>\s?/.test(line)){ closeList(); out.push('<div style="border-left:6rpx solid #3b6ef5;background:#f4f7ff;padding:12rpx 16rpx;margin:12rpx 0;color:#526071">'+inline(line.replace(/^>\s?/,''))+'</div>'); return; }
    if(!line.trim()){ closeList(); return; }
    closeList();
    out.push('<p style="margin:10rpx 0;line-height:1.75">'+inline(line)+'</p>');
  });
  closeList();
  if(inCode) out.push('</pre>');
  return out.join('');
}

Page({
  data: {
    doc:null, title:'', content:'', tags:'', favorite:false, folderId:'',
    folders:[], folderNames:[], folderIndex:0, folderLabel:'未分类',
    mode:'edit', html:'', dirty:false, wordCount:0, lineCount:0,
    cursor:0, toolbar:[
      { k:'h', label:'H' }, { k:'b', label:'B' }, { k:'q', label:'❝' },
      { k:'ul', label:'• 列表' }, { k:'code', label:'⌘' }, { k:'todo', label:'☑' }
    ]
  },

  onLoad(options){ this.docId = options.id; this.load(); },

  load(){
    app.bootstrap((err, db)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      const doc = (db.documents || []).find(d => d.doc_id === this.docId);
      if(!doc){ wx.showToast({title:'文档不存在',icon:'none'}); return; }
      /* P0：轻量 bootstrap 只给元数据，打开编辑时再取正文 */
      if (doc.contentTruncated) {
        app.api('/api/documents/' + this.docId, 'GET', {}, (e2, r2) => {
          if (!e2 && r2 && r2.doc) Object.assign(doc, r2.doc);
          doc.contentTruncated = false;
          this.applyDoc(doc, db);
        });
      } else this.applyDoc(doc, db);
    });
  },

  applyDoc(doc, db){
      const folders = db.folders || [];
      const names = ['未分类'].concat(folders.map(f => f.name));
      const idx = Math.max(0, folders.findIndex(f => f.folder_id === (doc.folder_id || '')) + 1);
      const base = { doc, title:doc.title, content:doc.content || '', tags:(doc.tags||[]).join(','), favorite:!!doc.favorite, folderId:doc.folder_id || '', folders, folderNames:names, folderIndex:idx, folderLabel:names[idx] };
      this.original = JSON.stringify({ title:base.title, content:base.content, tags:base.tags, folderId:base.folderId });
      this.setData({ ...base, dirty:false, html:renderMarkdown(base.content) }, ()=>this.count());
      this.checkDraft(doc);
  },

  checkDraft(doc){
    const key = 'cospace_doc_draft_' + this.docId;
    let draft = null;
    try { draft = JSON.parse(wx.getStorageSync(key) || 'null'); } catch(e){}
    if(!draft || !draft.ts) return;
    if(draft.ts <= Date.parse(String(doc.updated_at || '').replace(/-/g,'/'))) { wx.removeStorageSync(key); return; }
    wx.showModal({
      title:'发现未保存草稿', content:'上次编辑的内容还没保存，是否恢复？',
      success:(r)=>{
        if(r.confirm) this.setData({ title:draft.title, content:draft.content, tags:draft.tags, folderId:draft.folderId || '' }, ()=>{ this.count(); this.markDirty(); });
        else wx.removeStorageSync(key);
      }
    });
  },

  count(){
    const c = this.data.content;
    this.setData({ wordCount:c.replace(/\s/g,'').length, lineCount:c ? c.split('\n').length : 0 });
  },

  markDirty(){
    const now = JSON.stringify({ title:this.data.title, content:this.data.content, tags:this.data.tags, folderId:this.data.folderId });
    const dirty = now !== this.original;
    this.setData({ dirty, html:renderMarkdown(this.data.content) });
    clearTimeout(this._draftTimer);
    if(dirty){
      this._draftTimer = setTimeout(()=>{
        wx.setStorageSync('cospace_doc_draft_' + this.docId, {
          title:this.data.title, content:this.data.content, tags:this.data.tags,
          folderId:this.data.folderId, ts:Date.now()
        });
      }, 800);
    } else wx.removeStorageSync('cospace_doc_draft_' + this.docId);
  },

  onTitle(e){ this.setData({title:e.detail.value}, this.markDirty); },
  onContent(e){ this.setData({content:e.detail.value, cursor:e.detail.cursor || 0}, ()=>{ this.count(); this.markDirty(); }); },
  onTags(e){ this.setData({tags:e.detail.value}, this.markDirty); },
  onCursor(e){ if(typeof e.detail.cursor === 'number') this.setData({cursor:e.detail.cursor}); },
  onFolder(e){
    const i = Number(e.detail.value), f = this.data.folders[i - 1];
    this.setData({ folderIndex:i, folderId:f ? f.folder_id : '', folderLabel:this.data.folderNames[i] }, this.markDirty);
  },
  setMode(e){ this.setData({ mode:e.currentTarget.dataset.mode }); },

  insert(e){
    const kind = e.currentTarget.dataset.k;
    const map = {
      h:'# 标题\n', b:'**加粗文字**', q:'> 引用内容\n',
      ul:'- 列表项\n- 列表项\n', code:'```\n代码\n```\n', todo:'- [ ] 待办事项\n'
    };
    const text = this.data.content, pos = this.data.cursor || text.length;
    const next = text.slice(0,pos) + map[kind] + text.slice(pos);
    this.setData({ content:next, cursor:pos + map[kind].length }, ()=>{ this.count(); this.markDirty(); });
  },

  save(){
    if(!this.data.doc) return;
    if(!this.data.title.trim()){ wx.showToast({title:'标题不能为空',icon:'none'}); return; }
    const tags = this.data.tags.split(/[,，、]/).map(x=>x.trim()).filter(Boolean);
    app.api('/api/documents/'+this.docId,'PUT',{ title:this.data.title.trim(), content:this.data.content, tags, folderId:this.data.folderId },(err,r)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      wx.removeStorageSync('cospace_doc_draft_' + this.docId);
      wx.showToast({title:'已保存 v'+r.version});
      this.setData({ dirty:false }); this.load();
    });
  },

  undo(){
    if(!this.original) return;
    const o = JSON.parse(this.original);
    wx.removeStorageSync('cospace_doc_draft_' + this.docId);
    this.setData({ title:o.title, content:o.content, tags:o.tags, folderId:o.folderId }, ()=>{ this.count(); this.markDirty(); });
    wx.showToast({title:'已撤销修改'});
  },

  toggleFav(){
    app.api('/api/documents/'+this.docId+'/favorite','POST',{},(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      this.setData({ favorite:!this.data.favorite });
      wx.showToast({title:this.data.favorite?'已收藏':'已取消收藏'});
    });
  },
  summary(){
    app.api('/api/documents/'+this.docId+'/summary','GET',{},(err,r)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      wx.showModal({title:'智能摘要',content:r.summary+'\n\n建议标签：'+r.tags.join('、'),showCancel:false});
    });
  },
  remove(){
    wx.showModal({title:'确认删除',content:'删除后可在 Web 端回收站恢复',success:(res)=>{
      if(!res.confirm) return;
      app.api('/api/documents/'+this.docId,'DELETE',{},(err)=>{
        if(err){ wx.showToast({title:err,icon:'none'}); return; }
        wx.removeStorageSync('cospace_doc_draft_' + this.docId);
        wx.showToast({title:'已删除'}); setTimeout(()=>wx.navigateBack(),600);
      });
    }});
  }
});
