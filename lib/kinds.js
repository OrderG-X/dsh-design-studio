// 设计类型的唯一一份表（服务端用）：加新类型改这里，core / look / gallery/policy 都从这里取。
// client.js 是单独打包进页面的，有自己的一份，靠 test-client 里的对照测试看住。

/** 设计类型和默认画幅（宽, 高）。简历、单据证书按 A4 竖版（96dpi 下 794×1123 = 210×297mm） */
export const KIND_SIZE = { web: [1280, 800], app: [390, 844], miniprogram: [375, 812], tablet: [820, 1180], desktop: [1280, 800], embedded: [800, 480], poster: [1080, 1350], slides: [1280, 720], email: [640, 960], resume: [794, 1123], document: [794, 1123], bigscreen: [1920, 1080], diagram: [1600, 1000], dshplugin: [1280, 800], framed: [1280, 800] }

/** 画幅每边最小多少：嵌入式有 0.96 寸 160×80 这种小屏，64 起；别的类型 100 起（右侧栏 client.js 的 minSide 是同一条） */
export const minSide = (kind) => (kind === 'embedded' ? 64 : 100)

/** 'WxH' 这个类型收得下吗：切类型、分享打包、模板清单、看图工具都按这一条（收不下的当没写，回到页面写的画幅） */
export function sizeFits(size, kind) {
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(String(size || ''))
  return !!m && +m[1] >= minSide(kind) && +m[2] >= minSide(kind) && +m[1] <= 8000 && +m[2] <= 8000
}

/** 全部类型（顺序 = 界面里列出的顺序） */
export const KINDS = Object.keys(KIND_SIZE)

/** 页面 <meta name="dsh-design"> 里认的类型别名（比 core 的 parseKind 少，故意不合并） */
export const META_ALIAS = { phone: 'app', mobile: 'app', ios: 'app', android: 'app', mini: 'miniprogram', miniapp: 'miniprogram', weapp: 'miniprogram', wechat: 'miniprogram', 小程序: 'miniprogram', pad: 'tablet', ipad: 'tablet', pc: 'desktop', electron: 'desktop', tauri: 'desktop', mac: 'desktop', macos: 'desktop', windows: 'desktop', win: 'desktop', 桌面: 'desktop', 桌面软件: 'desktop', hmi: 'embedded', mcu: 'embedded', stm32: 'embedded', lvgl: 'embedded', qml: 'embedded', qt: 'embedded', 嵌入式: 'embedded', 嵌入式屏幕: 'embedded', 工控屏: 'embedded', 中控屏: 'embedded', social: 'poster', image: 'poster', slide: 'slides', deck: 'slides', ppt: 'slides', mail: 'email', cv: 'resume', 简历: 'resume', 履历: 'resume', invoice: 'document', receipt: 'document', quote: 'document', certificate: 'document', 单据: 'document', 发票: 'document', 收据: 'document', 报价单: 'document', 证书: 'document', 奖状: 'document', 合同: 'document', 名片: 'document', dataviz: 'bigscreen', datascreen: 'bigscreen', 大屏: 'bigscreen', 数据大屏: 'bigscreen', 可视化大屏: 'bigscreen', 驾驶舱: 'bigscreen', mindmap: 'diagram', roadmap: 'diagram', architecture: 'diagram', flowchart: 'diagram', 思维导图: 'diagram', 导图: 'diagram', 路线图: 'diagram', 架构图: 'diagram', 图表: 'diagram', 路线图与导图: 'diagram', '路线图·导图': 'diagram', dsh: 'dshplugin', 'dsh-plugin': 'dshplugin', dsh插件: 'dshplugin', frame: 'framed', 外框: 'framed', 自定外框: 'framed', 套外框: 'framed', 外壳: 'framed', 自定义外壳: 'framed' }

/** 纸张类（按 A4 印刷）：简历、单据证书。横版证书写 1123x794 */
export const PAPER = { resume: 1, document: 1 }
