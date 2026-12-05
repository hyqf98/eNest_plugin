/**
 * highlightSettings.js — 工作台「命令高亮」设置页：按词法类别选色，保存后写回 store 并即时应用
 */
import { commandTokens, darkSyntax, syntaxLabels, syntaxStyle } from './commandHighlight.js'

export function renderHighlightSettings(content,{store,apply}) {
  const saved=store.state.ui.commandHighlight||{},defaults=()=>syntaxStyle({},darkSyntax()).colors
  content.innerHTML=`<h2>命令高亮</h2><form class="wb-settings-form ssh-syntax-settings"><label><input name="enabled" type="checkbox">启用命令行高亮</label><label>配色<select name="palette"><option value="auto">跟随终端主题</option><option value="custom">自定义颜色</option></select></label><div class="ssh-syntax-colors"></div><label>自定义高亮词<input name="words" placeholder="例如 production, staging"></label><label>效果预览<output class="ssh-syntax-example"></output></label><div class="pack-toolbar"><button class="btn primary" type="submit">保存高亮设置</button><button type="button" data-defaults>恢复默认</button></div><span class="wb-settings-feedback" role="status" aria-live="polite"></span></form><details class="ssh-inline-help"><summary>高亮范围与词语格式</summary><p>只为空闲提示符上的命令着色，不改写命令、终端输出、密码输入或全屏程序。</p><p>用空格或逗号分隔，匹配完整词并区分大小写；不解析表达式。</p></details>`
  const form=content.querySelector('form'),fields=form.elements,colors=form.querySelector('.ssh-syntax-colors'),status=form.querySelector('[role=status]')
  colors.innerHTML=Object.entries(syntaxLabels).map(([key,label])=>`<label>${label}<input name="${key}" type="color"></label>`).join('')
  function fill(value){fields.enabled.checked=value.enabled!==false;fields.palette.value=value.palette==='custom'?'custom':'auto';fields.words.value=Array.isArray(value.keywords)?value.keywords.join(', '):'';const style=syntaxStyle(value,darkSyntax());for(const role of Object.keys(syntaxLabels))fields[role].value=style.colors[role]}
  function value(){return {enabled:fields.enabled.checked,palette:fields.palette.value,colors:Object.fromEntries(Object.keys(syntaxLabels).map(role=>[role,fields[role].value])),keywords:[...new Set(fields.words.value.split(/[\s,，]+/u).filter(Boolean))]}}
  function preview(){const prefs=value(),style=syntaxStyle(prefs,darkSyntax()),example=`printf '%s' "$HOME" | head -n 5 ${prefs.keywords[0]||'example'} # 示例`,output=form.querySelector('output');output.replaceChildren();let start=0
    for(const token of style.enabled?commandTokens(example,'zsh',style.words):[]){output.append(example.slice(start,token.start));const span=document.createElement('span');span.style.color=style.colors[token.kind];span.textContent=example.slice(token.start,token.end);output.append(span);start=token.end}output.append(example.slice(start))
    for(const role of Object.keys(syntaxLabels))fields[role].disabled=!prefs.enabled||prefs.palette!=='custom'
  }
  fill(saved);preview();form.oninput=()=>{status.textContent='';preview()};fields.palette.onchange=()=>{if(fields.palette.value==='auto'){const colors=defaults();for(const role of Object.keys(colors))fields[role].value=colors[role]}preview()}
  form.querySelector('[data-defaults]').onclick=()=>{fill({});preview();status.textContent='已恢复预览，保存后生效'}
  form.onsubmit=async event=>{event.preventDefault();const next=value();if(next.keywords.length>128||next.keywords.some(word=>word.length>64)){status.textContent='最多 128 个词，每词最多 64 个字符';return}const prior=store.state.ui.commandHighlight;if(await store.setUi({commandHighlight:next},true)===false){store.state.ui.commandHighlight=prior;status.textContent='保存失败，未应用';return}apply();status.textContent='已保存，当前终端已更新'}
}
