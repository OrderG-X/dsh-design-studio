// Tabler name / Phosphor name, Chinese display name, search aliases. A star selects a core concept.
export const concepts = {
  hardware: `
*power 电源 开机 关机 开关 供电
*bolt/lightning 闪电 电力 电压
*plug 插头 插座 连接电源
*battery/battery-full 电池 电量 满电
*battery-1/battery-low 低电量 电池 电量不足
*battery-charging 充电 电池充电
*wifi/wifi-high 无线网络 WiFi 无线联网
*bluetooth 蓝牙 无线连接
*cell-signal-5/cell-signal-full 信号 蜂窝网络 信号强度
*cpu 芯片 处理器 单片机
*gauge 仪表 压力表 压力 仪表盘 转速 pressure rpm
*circuit-motor 电机 马达 电动机
*adjustments/sliders 调节 旋钮 调速 参数 knob
*switch-3/toggle-right 开关 切换 启用
battery-2/battery-medium 半电量 电池
battery-4/battery-high 高电量 电池
battery-off/battery-empty 电池耗尽 空电池
wifi-off/wifi-slash 无网络 断网
bluetooth-connected 已连蓝牙 配对
usb USB接口 串口
antenna/antenna 天线 射频
router/router 路由器 网关
server/hard-drives 服务器 主机
database 数据库 存储
device-desktop/desktop 台式电脑 桌面 显示器
device-mobile/device-mobile 手机 移动端
device-tablet/device-tablet 平板 触摸屏
printer 打印机
keyboard 键盘 输入
mouse 鼠标
headphones 耳机
microphone 麦克风 录音
device-speaker/speaker-hifi 扬声器 喇叭
*circuit-voltmeter 电压表 测量电压
*circuit-ammeter 电流表 测量电流
*circuit-switch-open 电路断开 断路
circuit-switch-closed 电路接通 闭合
circuit-resistor 电阻
circuit-ground 接地 地线
circuit-capacitor 电容
circuit-diode 二极管
circuit-pushbutton 按钮 点动
*pipeline/pipe 管道 阀门 管路 valve
`,
  environment: `
*temperature/thermometer 温度 温控 温度计 测温 thermostat
*droplet-half/drop-half 湿度 相对湿度 加湿 humidity
*propeller/fan 风扇 风机 通风
*air-conditioning/ac-unit 空调 冷暖 温控 HVAC
*snowflake 制冷 冷却 雪花
*flame/fire 火焰 加热 制热
*droplet/drop 水滴 液位 用水
*sun 太阳 日间 亮度
*moon 月亮 夜间 睡眠
*bulb/lightbulb 灯泡 照明 灯光
*wind 风速 风向 自然风
*home/house 主页 首页 返回主页 智能家居
thermometer/thermometer-hot 高温 过热
temperature-minus/thermometer-cold 降温 低温
cloud 云 天气
cloud-rain/cloud-rain 雨水 降雨
mist/cloud-fog 雾 能见度
leaf 节能 生态
plant 植物 绿植
solar-panel 太阳能 光伏
sunrise/sun-horizon 日出 黎明
sunset 日落 黄昏
waves 海浪 水位
door 门 门禁
key 钥匙 密钥
bed 床 卧室
bath/bathtub 浴缸 浴室
sofa/couch 沙发 客厅
fridge/refrigerator 冰箱 冷藏
washing-machine 洗衣机
coffee 咖啡 饮品
`,
  safety: `
*alert-triangle/warning 报警 告警 警告 异常
*bell 铃铛 通知 提醒
*lock 锁 锁定 上锁
*lock-open 解锁 开锁
*shield-check 安全 防护 已验证
*activity/heartbeat 心率 心跳 脉搏 pulse
*medical-cross/first-aid 医疗十字 急救 医疗
*heart 心脏 健康 喜爱
*engine 发动机 引擎 汽车故障
*car 汽车 车载 车辆
*steering-wheel 方向盘 转向
*charging-pile/charging-station 充电桩 电动车
alarm/alarm 闹钟 报警器
siren 警笛 声光报警
*bell-ringing 铃响 来电
*shield 盾牌 防护
*fingerprint 指纹 生物识别
*eye 眼睛 可见 显示
eye-off/eye-slash 隐藏 不可见
stethoscope 听诊器 诊断
*pill 药片 药物
first-aid-kit 急救箱 医疗箱
ambulance 救护车 急救
wheelchair 轮椅 无障碍
lungs 肺部 呼吸
brain 大脑 神经
heartbeat/pulse 心电图 心率监测
*manual-gearbox/gearshift 变速箱 档位
*gas-station/gas-pump 加油站 燃油
traffic-lights/traffic-signal 红绿灯 交通
truck 卡车 物流
bike/bicycle 自行车 骑行
bus 公交车
train 火车 铁路
plane/airplane 飞机 航班
`,
  controls: `
*arrow-left 返回 向左 左 后退 back
*arrow-right 前进 向右 右
*arrow-up 上 向上 上移
*arrow-down 下 向下 下移
*chevron-left/caret-left 左箭头 返回 上一步
*chevron-right/caret-right 右箭头 下一步 展开
*chevron-down/caret-down 下拉 向下
*chevron-up/caret-up 收起 向上
*check 确认 完成 对勾
*x 关闭 取消 叉号
*plus 加 添加 新增 放大
*minus 减 移除 缩小
*refresh/arrows-clockwise 刷新 重载 同步
*settings/gear 设置 配置 齿轮
*menu/list 菜单 导航
*search/magnifying-glass 搜索 查找
*filter/funnel 筛选 过滤
*dots/dots-three 更多 省略号
*volume/speaker-high 音量 声音 扬声器
*volume-off/speaker-slash 静音 关闭声音
*player-play/play 播放 开始
*player-pause/pause 暂停
*player-stop/stop 停止
*player-skip-forward/skip-forward 下一首 快进
*player-skip-back/skip-back 上一首 快退
*clock 时钟 时间
*stopwatch/timer 定时器 计时 秒表
*hourglass 沙漏 等待
arrows-maximize/corners-out 全屏 最大化
arrows-minimize/corners-in 退出全屏 最小化
arrows-sort/arrows-down-up 排序 升降序
switch-horizontal/arrows-left-right 交换 切换方向
repeat 循环 重复
arrows-shuffle/shuffle 随机播放
arrow-back-up/arrow-u-up-left 撤销 撤回
arrow-forward-up/arrow-u-up-right 重做 恢复
zoom-in/magnifying-glass-plus 放大镜 放大
zoom-out/magnifying-glass-minus 缩小镜 缩小
layout-grid/squares-four 网格 布局
list-check/checklist 清单 待办
*circle-check/check-circle 成功 已完成
circle-x/x-circle 失败 错误
*info-circle/info 信息 提示
help/question 帮助 问号
loader/spinner 加载 处理中
login/sign-in 登录
logout/sign-out 登出 退出
`,
  workspace: `
*device-floppy/floppy-disk 保存 存盘
*pencil 编辑 铅笔 修改
*trash 删除 垃圾桶 移除
*copy 复制 副本
*share/share-network 分享 转发
*upload 上传 导入
*download 下载 导出
*user 用户 账户 个人
*users 团队 成员 群组
*file 文件 文档
*folder 文件夹 目录
*calendar 日历 日期
*chart-bar 图表 柱状图 统计
*chart-line 折线图 趋势 曲线
*wallet 钱包 余额
*shopping-cart 购物车 采购
*message/chat-circle 消息 聊天 对话
*mail/envelope 邮件 信封
*camera 相机 拍照
*map-pin 定位 位置 地点
*thumb-up/thumbs-up 点赞 赞同
*star 收藏 星标 评分
*bookmark 书签 标记
*photo/image 图片 照片
*link 链接 网址
*clipboard 剪贴板 粘贴
*video/video-camera 视频 录像
*phone/phone 电话 拨号
*world/globe 地球 全球 语言
chart-pie/chart-pie 饼图 占比
chart-area/chart-line-up 面积图 增长
report/file-text 报表 报告
table 表格 数据表
note 便签 备注
book 书籍 阅读
archive 归档 档案
files 文件集 多文档
paperclip 附件 回形针
send/paper-plane-tilt 发送 投递
inbox/tray 收件箱
at 艾特 提及
map 地图 路线
compass 指南针 导航
flag 旗帜 标志
navigation/navigation-arrow 导航箭头 航向
credit-card 信用卡 支付
receipt 收据 票据
cash/money 现金 金钱
coins 硬币 积分
basket 购物篮
building-store/storefront 店铺 商店
package 包裹 包装
tag 标签 价格
*qrcode/qr-code 二维码 扫码
barcode 条形码
scan 扫描 识别
gift 礼物 赠品
briefcase 公文包 工作
address-book 通讯录 联系人
id/identification-card 证件 身份
messages/chats 会话 群聊
music/music-notes 音乐 音频
palette 调色板 颜色
brush/paint-brush 画笔 绘制
crop 裁剪 剪裁
scissors 剪刀 剪切
eraser 橡皮擦 擦除
layers-intersect/stack 图层 堆叠
code 代码 开发
terminal 终端 控制台
bug 缺陷 调试
*tools/wrench 工具 维修
hammer 锤子 施工
magnet 磁铁 吸附
ruler 尺子 测量
`,
}
