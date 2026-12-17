import React from 'react'
import VisualWorkbench from './VisualWorkbench.jsx'

// 只依赖插槽服务；不使用工作区 / 会话 / 布局等其它宿主能力。
export const inject = ['slots']

function VisualWorkbenchIcon(props) {
  const size = (props && props.size) || 16
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="2.2" />
      <circle cx="5.5" cy="5.9" r="1.1" fill="currentColor" stroke="none" />
      <path d="M2.6 11.8 6.1 8.4l2.4 2.2 2.2-2 2.7 2.9" />
    </svg>
  )
}

export function apply(ctx) {
  // 主区域入口：key 固定为 visual-workbench。
  ctx.slots.inject('main', () =>
    ctx.slots.register({ name: 'main', key: 'visual-workbench' }, VisualWorkbench)
  )

  // 侧栏入口：id 与中文标签固定为 visual-workbench / 视觉工作台。
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: 'visual-workbench',
        order: 9,
        label: () => '视觉工作台'
      },
      VisualWorkbenchIcon
    )
  )
}
