/**
 * chartEngine.mjs — echarts 按需注册（柱 / 折线 / 饼 / 散点 + 网格 / 图例 / 提示 / Canvas 渲染），避免整包引入。
 */
import { use } from 'echarts/core'
import { BarChart, LineChart, PieChart, ScatterChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

use([BarChart, LineChart, PieChart, ScatterChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])
export { init } from 'echarts/core'
