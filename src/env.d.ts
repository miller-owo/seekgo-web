declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}

declare module '*.css' {}

/** 图片资源经 asset/resource 处理后导出为 URL */
declare module '*.png' {
  const url: string
  export default url
}

declare module '*.svg' {
  const url: string
  export default url
}

/** 公开 API 的地址，见 rspack.config.ts 的 createConfig */
declare const __API_ORIGIN__: string

/** 本地 GenUI 引擎的版本目录。 */
declare const __GENUI_ASSET_DIR__: string

/** 构建时注入 dsh-genui 包内的 Skill 全文。 */
declare const __GENUI_SKILL__: string

/** Prism 语言包通过副作用注册到全局 Prism */
declare module 'prismjs/components/*' {}

/** KaTeX 化学公式扩展通过副作用注册到 KaTeX */
declare module 'katex/contrib/mhchem' {}
