// AGH community plugin: 会话地图（Synapse）知识与契约。
//
// 源包是一个网页可视化工作台：它向旧宿主的网页服务注册了 /synapse/api/* 路由
// （工作区、线程、分支、整轮正文、归档、聚焦），把一份浏览器脚本注入宿主的
// 客户端 UI 包，并读取宿主的会话服务与内置会话日志。这些都属于宿主进程自身的
// 网页/会话/客户端面：AGH 的社区插件面（tools、skills、hooks、projections、
// services、slots、resources、eventLog、providers、profileRuntime、self）
// 没有「注册网页路由」「改写宿主客户端 UI」「直接遍历宿主会话日志」这些入口，
// 因此本包不声明它们，也不伪造等价的本地文件或环境变量通道。
//
// 可以完整保留的是地图的数据与接口契约：工作区/线程/分支图的存储与版本迁移、
// 会话事件到画布卡片的投影口径、正文按需分页与体积上限、跨进程写入锁与可读
// 错误。这些写成一份随包技能，代理依据调用方提供的事件流与接口返回照做即可，
// 不需要宿主新增能力。

import { readFileSync } from 'node:fs'

const SKILL_PATH = new URL('./SKILL.md', import.meta.url)

const SKILL_DESCRIPTION =
  '会话地图（Synapse）的完整契约：工作区/线程/分支图与隐藏会话集合的存储形态与版本迁移、会话事件到画布卡片的投影规则（注入用户行剔除、工具调用折叠进所属轮次、280 字符预览与来源序号去重）、正文按需分页与 512 KiB 等体积上限、以及跨进程写入锁、陈旧锁判定与可读错误的约定。'

/** 宿主入口：只注册一份说明地图行为契约的技能，不注册工具、不发起请求。 */
export const main = {
  inject: ['skills'],
  apply(ctx) {
    if (!ctx.skills || typeof ctx.skills.register !== 'function') return
    ctx.skills.register({
      name: 'synapse',
      description: SKILL_DESCRIPTION,
      body: readFileSync(SKILL_PATH, 'utf8'),
    })
  },
}
