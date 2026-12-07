/**
 * references — 灵感页「参考网站」的内置清单。
 *
 * 只存链接，不抓取、不内置对方内容：点开后由系统默认浏览器打开站点本身，
 * 浏览、搜索、复制提示词都在原站完成。许可以及「是否开源」都如实体现在 license 字段里，
 * 排序把开源宽松许可放在前面。
 *
 * 站点改版或下线时只改这一个文件。新增条目要求：
 * - url 是 https，且不登录就能浏览（需要付费才能看内容的不收）；
 * - license 写清真实的许可名称，拿不准就写「未声明」，不要猜；
 * - 独立站点加 repo 指向它的源码仓库：站点打不开时仍有稳定入口。
 */

export const REFERENCES = [
  {
    id: 'gpt-image-2',
    name: 'GPT Image 2 提示词与案例库',
    url: 'https://gpt-image2.canghe.ai',
    repo: 'https://github.com/freestylefly/awesome-gpt-image-2',
    description: '530+ 个中文案例与 20 多套模板，附完整提示词和生成记录',
    license: 'MIT'
  },
  {
    id: 'visual-prompt-cookbook',
    name: 'AI Visual Prompt Cookbook',
    url: 'https://prompts.vigocreativeai.com/site/',
    repo: 'https://github.com/VigoZhao/AI-Visual-Prompt-Cookbook',
    description: '344 个海报、拼贴、编辑设计类风格，每个带预览图，可直接复制',
    license: 'MIT'
  },
  {
    id: 'nano-banana-images',
    name: 'Awesome Nano Banana images',
    url: 'https://picotrex.github.io/Awesome-Nano-Banana-images/',
    repo: 'https://github.com/PicoTrex/Awesome-Nano-Banana-images',
    description: 'Nano Banana 案例集的中英双语站点，灵感页「案例集」的数据来源',
    license: 'Apache-2.0'
  },
  {
    id: 'sdxl-prompt-styler',
    name: 'sdxl_prompt_styler 风格库',
    url: 'https://github.com/twri/sdxl_prompt_styler',
    description: '106 个 SDXL 画风：赛博朋克、蒸汽朋克、水彩、漫画、像素等，JSON 格式',
    license: 'MIT'
  },
  {
    id: 'baoyu-skills',
    name: 'baoyu-skills',
    url: 'https://github.com/JimLiu/baoyu-skills',
    description: '大量风格与版式提示词参考，中文，附各风格的成品示例',
    license: 'MIT'
  },
  {
    id: 'clio-style-preview',
    name: 'clio style preview',
    url: 'https://lumenastrum.github.io/clio-style-preview/',
    repo: 'https://github.com/lumenastrum/clio-style-preview',
    description: '414 个纯画风（动漫、卡通、漫画、绘画），同一主体对比预览',
    license: '非标准'
  },
  {
    id: 'midlibrary',
    name: 'Midlibrary',
    url: 'https://midlibrary.io/categories',
    description: '约 1.2 万条风格，按画家、流派、技法分 16 类；免费浏览，收藏需付费',
    license: '专有'
  }
]

/** 用系统默认浏览器打开一个参考网站；成功返回 true，权限不足或被拒绝返回 false。 */
export async function openReference(url) {
  const enest = window.enest || window.zapi
  if (!enest?.shell?.openExternal) return false
  try {
    return (await enest.shell.openExternal(url)) !== false
  } catch {
    return false
  }
}
