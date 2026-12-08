// Docs page helpers: the phone menu toggle and light syntax colours for code blocks.
(function () {
  // Phone menu: the sidebar collapses under the nav; this button opens it.
  var aside = document.querySelector("aside");
  var btn = aside && aside.querySelector(".sidetoggle");
  if (btn) {
    btn.addEventListener("click", function () {
      var open = aside.classList.toggle("open");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  // Code blocks: colour shell comments, prompts, quoted strings and JSON keys.
  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function line(src) {
    var out = "", i = 0, q = null, start = 0;
    var m = /^(\s*)\$ /.exec(src);
    if (m) {
      out += m[1] + '<span class="tp">$</span> ';
      i = start = m[0].length;
    }
    for (; i < src.length; i++) {
      var ch = src[i];
      if (q) {
        if (ch === "\\") { i++; continue; }
        if (ch === q) {
          var str = src.slice(start, i + 1);
          var isKey = q === '"' && /^\s*:/.test(src.slice(i + 1));
          out += '<span class="' + (isKey ? "tk" : "ts") + '">' + esc(str) + "</span>";
          q = null; start = i + 1;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        out += esc(src.slice(start, i));
        q = ch; start = i;
        continue;
      }
      if (ch === "#" && (i === 0 || /\s/.test(src[i - 1])) && (i + 1 >= src.length || /\s/.test(src[i + 1]))) {
        out += esc(src.slice(start, i)) + '<span class="tc">' + esc(src.slice(i)) + "</span>";
        return out;
      }
    }
    return out + esc(src.slice(start));
  }
  var blocks = document.querySelectorAll("pre > code");
  for (var b = 0; b < blocks.length; b++) {
    var code = blocks[b];
    if (code.children.length) continue;
    code.innerHTML = code.textContent.split("\n").map(line).join("\n");
  }
})();
