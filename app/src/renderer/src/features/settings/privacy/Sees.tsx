/**
 * Feature: settings. Privacy › "What miyagi sees" (ROADMAP 5.4): one row per source from facts.ts, each with one calm
 * line and, on the right, "On this Mac" or where it goes. Read only: the switches live in Privacy.tsx. Neutral chrome,
 * no hue on any row (leaving the Mac is not a warning, it is just said plainly).
 */
import { AppWindow, Bug, Cable, ChartColumn, CodeXml, Folder, Link, Monitor, Search, Server, SquareCode, SquareTerminal, UserRound, Video, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { here } from '../here'
import { Group, Note, Plain, Row } from '../ui'
import { FACTS, ROUTE, type FactId } from './facts'

const ICON: Record<FactId, LucideIcon> = {
  screen: Monitor,
  code: CodeXml,
  editor: SquareCode,
  apps: AppWindow,
  terminal: SquareTerminal,
  connected: Cable,
  searches: Search,
  videos: Video,
  account: UserRound,
  link: Link,
  cloud: Server,
  progress: Folder,
  crash: Bug,
  usage: ChartColumn
}

export function Sees(): ReactNode {
  return (
    <div className="flex flex-col gap-[8px]">
      <Group label="What miyagi sees" inset={64}>
        {FACTS.map((f) => (
          <Row
            key={f.id}
            minH={64}
            icon={ICON[f.id]}
            label={f.label}
            caption={here(f.line)}
            right={<Plain>{here(f.where)}</Plain>}
          />
        ))}
      </Group>
      <Note>{ROUTE}</Note>
    </div>
  )
}
