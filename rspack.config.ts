import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@rspack/cli'
import { rspack, type Compiler, type Configuration } from '@rspack/core'

const dev = process.env.NODE_ENV !== 'production'
/**
 * 当前命令是不是 `rspack serve`。
 * 不能只看 NODE_ENV：有些终端会带着 `NODE_ENV=production` 启动开发服务器，
 * 那时产物按生产模式编译，但服务方式仍是开发服务器（这次要防的白屏正好出在这个组合下）。
 */
const serving = process.argv.includes('serve')
const targets = ['chrome >= 105', 'edge >= 105', 'safari >= 16', 'firefox >= 110']
const root = path.dirname(fileURLToPath(import.meta.url))
/** 开发服务器端口/监听地址，由 `dsgo` 启动器通过环境变量覆盖 */
const port = Number(process.env.DSGO_PORT ?? 3040)
const host = process.env.DSGO_HOST || '127.0.0.1'
const openBrowser = process.env.DSGO_OPEN === '1'
const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as { version: string }

const require = createRequire(import.meta.url)
const genuiPackage = require.resolve('@changfenhuang/dsh-genui/package.json')
const { version: genuiVersion } = JSON.parse(readFileSync(genuiPackage, 'utf8')) as {
  version: string
}
const genuiRoot = path.dirname(genuiPackage)
const genuiAssetDir = `static/genui/${genuiVersion}/`
const standaloneName = 'standalone-runtime'
const standaloneOutput = path.join(root, 'build', 'genui-standalone')
const genuiAssets = ['echarts-core', 'echarts-full', 'icons', 'maplibre', 'mermaid', 'three']

/**
 * 关掉 `rspack serve` 自动注入的进度条。
 * CLI 给每个编译器各塞一个 ProgressPlugin，默认画成 `● ━━━ (75%) optimize graph` 这样的动态条；
 * 本项目有两个编译器就是两条，而 dev-middleware 打日志只顾换行，会和进度条的游标互相踩，
 * 终端里就留下停在 75% 的残影（`optimize chunks` 是 75.92%，`optimize graph` 已是 77.24%）。
 * 构建只要几百毫秒，这里用一个空 handler 顶掉默认注入，终端只留 compiled successfully。
 */
const quietProgress = () => new rspack.ProgressPlugin(() => {})

const cssLoader = {
  loader: 'builtin:lightningcss-loader',
  options: { targets },
}
const cssRules = [
  { test: /\.module\.css$/, type: 'css/module', use: [cssLoader] },
  { test: /\.css$/, exclude: /\.module\.css$/, type: 'css', use: [cssLoader] },
]
const cssModules = {
  parser: { 'css/module': { namedExports: false } },
  generator: { 'css/module': { localIdentName: '[local]-[hash:6]' } },
}
const scriptRule = (development: boolean) => ({
  test: /\.(j|t)sx?$/,
  exclude: (file: string) =>
    /[\\/]node_modules[\\/]/.test(file) &&
    !/[\\/]@changfenhuang[\\/]dsh-genui[\\/]src[\\/]/.test(file),
  loader: 'builtin:swc-loader',
  options: {
    jsc: {
      parser: { syntax: 'typescript', tsx: true },
      transform: { react: { runtime: 'automatic', development } },
      externalHelpers: true,
    },
    env: { targets },
  },
  type: 'javascript/auto',
})

/** 独立 HTML 只携带这一个运行时脚本，样式和字体不能依赖宿主。 */
const inlineStandaloneCss = {
  apply(compiler: Compiler) {
    compiler.hooks.thisCompilation.tap('InlineGenuiStandaloneCss', (compilation) => {
      compilation.hooks.processAssets.tap(
        {
          name: 'InlineGenuiStandaloneCss',
          stage: rspack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_INLINE,
        },
        () => {
          const css = compilation.getAsset(`${standaloneName}.css`)
          const js = compilation.getAsset(`${standaloneName}.js`)
          if (!css || !js) {
            throw new Error('Missing standalone GenUI script or stylesheet')
          }
          const style = `;(()=>{const style=document.createElement('style');style.textContent=${JSON.stringify(css.source.source().toString())};document.head.append(style)})();`
          compilation.updateAsset(js.name, new rspack.sources.ConcatSource(js.source, style))
          compilation.deleteAsset(css.name)
        }
      )
    })
  },
}

const createStandaloneConfig = (): Configuration => {
  const client = path.join(genuiRoot, 'src/client')
  const katexStyles = createRequire(genuiPackage).resolve('katex/dist/katex.min.css')
  return {
    name: 'genui-standalone',
    mode: dev ? 'development' : 'production',
    devServer: false,
    devtool: false,
    entry: { [standaloneName]: [path.join(client, 'standalone/runtime.tsx'), katexStyles] },
    output: {
      path: standaloneOutput,
      filename: '[name].js',
      cssFilename: '[name].css',
      asyncChunks: false,
    },
    optimization: { minimize: true, nodeEnv: 'production' },
    module: {
      ...cssModules,
      rules: [...cssRules, scriptRule(false), { test: /\.(woff2?|ttf)$/, type: 'asset/inline' }],
    },
    plugins: [
      quietProgress(),
      new rspack.NormalModuleReplacementPlugin(/[\\/]asset-loader\.ts$/, (data) => {
        if (path.resolve(data.context, data.request) === path.join(client, 'asset-loader.ts')) {
          data.request = path.join(client, 'standalone/asset-loader.ts')
        }
      }),
      inlineStandaloneCss,
    ],
    performance: { hints: false },
  }
}

type ConfigOptions = {
  /** 公开 API 的地址，注入为 __API_ORIGIN__ */
  apiOrigin?: string
  /** 开发服务器配置，支持本地接口代理 */
  devServer?: Configuration['devServer']
}

const createAppConfig = ({
  apiOrigin = 'https://api.deepseek.com',
  devServer,
}: ConfigOptions): Configuration => ({
  name: 'seekgo',
  dependencies: ['genui-standalone'],
  mode: dev ? 'development' : 'production',
  entry: './src/main.tsx',
  output: {
    path: path.resolve(root, 'dist'),
    // 运行时按当前脚本地址推导资源路径，file:// 下异步 chunk、字体都按相对位置加载
    publicPath: 'auto',
    // 开发服务器用固定文件名：重建后页面手里那份 index.html 仍能加载到资源。
    // 带内容哈希时，自动打开的页面只要在加载途中撞上一次重建，脚本就会 404，白屏到手动刷新。
    filename: serving ? 'static/js/[name].js' : 'static/js/[name].[contenthash:8].js',
    chunkFilename: serving
      ? 'static/js/async/[name].js'
      : 'static/js/async/[name].[contenthash:8].js',
    cssFilename: serving ? 'static/css/[name].css' : 'static/css/[name].[contenthash:8].css',
    cssChunkFilename: serving
      ? 'static/css/async/[name].css'
      : 'static/css/async/[name].[contenthash:8].css',
    assetModuleFilename: 'static/media/[name].[contenthash:8][ext]',
    clean: true,
  },
  devtool: dev ? 'cheap-module-source-map' : false,
  // 开发模式预编译异步模块，保持首次加载代码高亮和公式时的页面状态
  lazyCompilation: false,
  resolve: {
    extensions: ['.tsx', '.ts', '.js'],
    // 将 .js 导入路径解析到同名 .ts、.tsx 或 .js 文件
    extensionAlias: { '.js': ['.ts', '.tsx', '.js'] },
  },
  module: {
    ...cssModules,
    rules: [
      ...cssRules,
      scriptRule(dev),
      { test: /\.(woff2?|ttf)$/, type: 'asset/resource' },
      { test: /\.(png|jpe?g|webp|gif|svg)$/, type: 'asset/resource' },
    ],
  },
  plugins: [
    quietProgress(),
    // 经典 defer 脚本支持 file:// 页面的资源加载
    new rspack.HtmlRspackPlugin({
      template: './src/index.html',
      scriptLoading: 'defer',
      favicon: path.resolve(root, 'src/assets/seekgo-favicon.png'),
      meta: { 'application-version': version },
    }),
    new rspack.DefinePlugin({
      __API_ORIGIN__: JSON.stringify(apiOrigin),
      __GENUI_ASSET_DIR__: JSON.stringify(genuiAssetDir),
      __GENUI_SKILL__: JSON.stringify(
        readFileSync(require.resolve('@changfenhuang/dsh-genui/skill'), 'utf8')
      ),
    }),
    new rspack.CopyRspackPlugin({
      patterns: [
        ...genuiAssets.map((asset) => ({
          from: path.join(path.dirname(genuiPackage), 'lib/assets', `${asset}.js`),
          to: `${genuiAssetDir}${asset}.js`,
          toType: 'file' as const,
          // 这些是上游已构建的独立脚本，不能再经应用的压缩器重写。
          info: { minimized: true },
        })),
        {
          from: path.join(standaloneOutput, `${standaloneName}.js`),
          to: `${genuiAssetDir}${standaloneName}.js`,
          toType: 'file',
          info: { minimized: true },
        },
        {
          from: path.join(genuiRoot, 'THIRD_PARTY_NOTICES.md'),
          to: 'licenses/dsh-genui-THIRD-PARTY.md',
          toType: 'file',
        },
        { from: path.resolve(root, 'LICENSE'), to: 'LICENSE', toType: 'file' },
        { from: path.resolve(root, 'NOTICE'), to: 'NOTICE', toType: 'file' },
        { from: path.resolve(root, 'licenses'), to: 'licenses', toType: 'dir' },
      ],
    }),
  ],
  performance: { hints: false },
  devServer:
    devServer === false
      ? false
      : {
          port,
          host,
          open: openBrowser,
          // 开发资源固定文件名，不能沿用浏览器缓存，否则刷新后可能还是旧代码
          headers: { 'Cache-Control': 'no-store' },
          ...devServer,
        },
})

/** 构建站点与独立 HTML 的渲染器，支持自定义 API 地址和开发服务器选项。 */
export const createConfig = (options: ConfigOptions = {}): Configuration[] => [
  createAppConfig(options),
  createStandaloneConfig(),
]

// eslint-disable-next-line import/no-default-export
export default defineConfig(createConfig())
