/* 题面富文本渲染：把 OJ 题面里残留的 Markdown 公式（$...$ / $$...$$ / \(...\) / \[...\]）
 * 用本机内置的 KaTeX 渲染成 HTML；同时处理粗体、行内代码与简单链接，其余一律按纯文本转义。
 * 不联网、不引入外部脚本，公式源码来自 OJ 页面本身（KaTeX / MathJax 节点的 TeX annotation）。 */
window.MDMATH = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hasKatex = () => typeof window.katex !== 'undefined' && window.katex && typeof window.katex.renderToString === 'function';

  const renderTex = (tex, display) => {
    const src = String(tex || '').trim();
    if (!src) return '';
    if (hasKatex()) {
      try {
        const html = window.katex.renderToString(src, { displayMode: !!display, throwOnError: false, strict: 'ignore', trust: false, output: 'html' });
        return display ? `<div class="md-math-d">${html}</div>` : `<span class="md-math-i">${html}</span>`;
      } catch (_) { /* 落到下面的原样文本 */ }
    }
    /* 公式库不可用或渲染失败：保留 $ 定界符原样显示，至少不丢公式源码 */
    const raw = esc(src);
    return display ? `<div class="md-math-d md-math-raw">$$${raw}$$</div>` : `<span class="md-math-i md-math-raw">$${raw}$</span>`;
  };

  /* 行内 Markdown（仅覆盖题面常见的图片 / 粗体 / 行内代码 / 链接），输入已转义 */
  const inlineMd = html => html
    .replace(/!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g, '<img class="md-img" src="$2" alt="$1" loading="lazy">')
    .replace(/`([^`\n]+)`/g, '<code class="md-code">$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a class="md-link" href="$2" target="_blank" rel="noopener">$1</a>');

  const plainHtml = chunk => inlineMd(esc(chunk)).replace(/\r\n?|\n/g, '<br>');

  /* 判断行内 $...$ 是否像公式：避免把「$5 和 $10」这类金额当公式 */
  const looksLikeTex = tex => {
    if (!tex || tex.length > 800) return false;
    if (/^\s|\s$/.test(tex)) return false;
    if (/\n/.test(tex)) return false;
    /* 有反斜杠命令或常见数学符号，基本可判定为公式 */
    if (/\\[a-zA-Z]+|[\^_{}=<>+\-*/]/.test(tex)) return true;
    /* 纯字母/数字且不含空格（如 $a$、$n$、$N$）也算公式；含空格又无符号的不算 */
    return /^[^\s]+$/.test(tex);
  };

  const render = text => {
    const s = String(text ?? '');
    if (!s) return '';
    let out = '', buf = '', i = 0;
    const flush = () => { if (buf) { out += plainHtml(buf); buf = ''; } };
    while (i < s.length) {
      const c = s[i];
      /* 转义美元符号 \$ 按字面输出，不当作公式起始 */
      if (c === '\\' && s[i + 1] === '$') { buf += '$'; i += 2; continue; }
      let open = '', close = '', display = false;
      if (c === '$' && s[i + 1] === '$') { open = '$$'; close = '$$'; display = true; }
      else if (c === '\\' && s[i + 1] === '[') { open = '\\['; close = '\\]'; display = true; }
      else if (c === '\\' && s[i + 1] === '(') { open = '\\('; close = '\\)'; display = false; }
      else if (c === '$') { open = '$'; close = '$'; display = false; }
      if (open) {
        const from = i + open.length;
        const end = s.indexOf(close, from);
        if (end > from) {
          const tex = s.slice(from, end);
          const ok = display ? !!tex.trim() && tex.length <= 4000 : looksLikeTex(tex);
          if (ok) {
            flush();
            out += renderTex(tex, display);
            i = end + close.length;
            continue;
          }
        }
        /* 不构成公式：按普通字符继续扫描（多字符定界符回退一个字符，避免吞掉后续合法公式） */
        buf += c; i += 1; continue;
      }
      buf += c; i++;
    }
    flush();
    return out;
  };

  return { render, renderTex, esc };
})();
