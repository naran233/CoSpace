/* 轻量 Markdown 渲染器：标题/粗体/行内代码/列表/引用/代码块/链接，用于文档实时预览 */
function mdRender(src) {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const lines = String(src || '').split('\n');
  let out = '', i = 0, inCode = false, codeBuf = [];
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line.trim())) {
      if (!inCode) { inCode = true; codeBuf = []; }
      else { out += '<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>'; inCode = false; }
      i++; continue;
    }
    if (inCode) { codeBuf.push(line); i++; continue; }
    let m;
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) { const n = m[1].length; out += `<h${n}>${inline(m[2])}</h${n}>`; i++; continue; }
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { items.push(inline(lines[i].replace(/^\s*[-*]\s+/, ''))); i++; }
      out += '<ul>' + items.map(x=>`<li>${x}</li>`).join('') + '</ul>'; continue;
    }
    if (/^\s*\d+[\.、]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[\.、]\s+/.test(lines[i])) { items.push(inline(lines[i].replace(/^\s*\d+[\.、]\s+/, ''))); i++; }
      out += '<ol>' + items.map(x=>`<li>${x}</li>`).join('') + '</ol>'; continue;
    }
    if (/^>\s?/.test(line)) {
      const items = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { items.push(inline(lines[i].replace(/^>\s?/, ''))); i++; }
      out += '<blockquote>' + items.join('<br>') + '</blockquote>'; continue;
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) { out += '<hr>'; i++; continue; }
    if (!line.trim()) { i++; continue; }
    out += '<p>' + inline(line) + '</p>'; i++;
  }
  if (inCode) out += '<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>';
  return out;
}
