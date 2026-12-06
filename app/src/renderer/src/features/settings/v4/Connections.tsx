/**
 * Feature: settings, Apps panel (integrations, Dec 6). The learner's opt-in connections, so checks can read work that
 * lives in a cloud app or a plugin: a Google Sheet (its share link), Notion (an integration secret), Onshape (API
 * keys), and the miyagi Figma plugin (where to import it from). main/features/connections.ts stores them in
 * ~/.miyagi/connections.json for the engine; nothing is connected until the learner adds it here, and Remove takes it out.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { bridge, isElectron } from '../../../bridge'
import { Field, QuietButton } from '../../../core/ui/atoms'
import { Group, Plain, Row } from '../ui'
import { CONNECT } from './facts'

type ConnStatus = { sheets: string[]; notion: boolean; onshape: boolean }
const EMPTY: ConnStatus = { sheets: [], notion: false, onshape: false }

async function call(channel: string, arg?: unknown): Promise<ConnStatus | string> {
  if (!isElectron) return EMPTY
  try {
    return (await bridge.invoke<ConnStatus>(channel, arg)) ?? EMPTY
  } catch (e) {
    const msg = e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : ''
    return msg || CONNECT.failed
  }
}

export function ConnectionsGroup(): ReactNode {
  const [st, setSt] = useState<ConnStatus>(EMPTY)
  const [sheet, setSheet] = useState('')
  const [notion, setNotion] = useState('')
  const [access, setAccess] = useState('')
  const [secret, setSecret] = useState('')
  const [note, setNote] = useState<Record<string, string>>({})
  useEffect(() => {
    void call('connections:status').then((r) => typeof r !== 'string' && setSt(r))
  }, [])
  const run = async (key: string, channel: string, arg?: unknown, clear?: () => void): Promise<void> => {
    const r = await call(channel, arg)
    if (typeof r === 'string') return setNote((n) => ({ ...n, [key]: r }))
    setSt(r)
    setNote((n) => ({ ...n, [key]: '' }))
    clear?.()
  }
  const caption = (key: string, line: string): string => note[key] || line
  return (
    <Group label={CONNECT.group}>
      <div data-app="connect-sheets">
        <Row
          label="Google Sheets"
          caption={caption('sheets', st.sheets.length ? `${CONNECT.sheetsOn} ${st.sheets.length} linked.` : CONNECT.sheets)}
          right={st.sheets.length ? <QuietButton label="Remove" onClick={() => void run('sheets', 'connections:remove', 'google_sheets')} /> : undefined}
        />
        <Field value={sheet} onChange={setSheet} placeholder="https://docs.google.com/spreadsheets/d/…" onEnter={() => void run('sheets', 'connections:sheet', sheet, () => setSheet(''))} />
      </div>
      <div data-app="connect-notion">
        <Row
          label="Notion"
          caption={caption('notion', st.notion ? CONNECT.notionOn : CONNECT.notion)}
          right={st.notion ? <QuietButton label="Remove" onClick={() => void run('notion', 'connections:remove', 'notion')} /> : undefined}
        />
        {!st.notion && <Field secret value={notion} onChange={setNotion} placeholder="ntn_…" onEnter={() => void run('notion', 'connections:notion', notion, () => setNotion(''))} />}
      </div>
      <div data-app="connect-onshape">
        <Row
          label="Onshape"
          caption={caption('onshape', st.onshape ? CONNECT.onshapeOn : CONNECT.onshape)}
          right={
            st.onshape ? (
              <QuietButton label="Remove" onClick={() => void run('onshape', 'connections:remove', 'onshape')} />
            ) : (
              <QuietButton label="Connect" onClick={() => void run('onshape', 'connections:onshape', { accessKey: access, secretKey: secret }, () => (setAccess(''), setSecret('')))} />
            )
          }
        />
        {!st.onshape && (
          <>
            <Field secret value={access} onChange={setAccess} placeholder="Access key" />
            <Field secret value={secret} onChange={setSecret} placeholder="Secret key" />
          </>
        )}
      </div>
      <div data-app="connect-figma">
        <Row
          label="Figma"
          caption={caption('figma', CONNECT.figma)}
          right={
            <QuietButton
              label="Show plugin"
              onClick={() =>
                void (isElectron ? bridge.invoke<boolean>('connections:figma-plugin') : Promise.resolve(true)).then(
                  (ok) => setNote((n) => ({ ...n, figma: ok ? '' : CONNECT.figmaMissing })),
                  () => setNote((n) => ({ ...n, figma: CONNECT.figmaMissing }))
                )
              }
            />
          }
        />
      </div>
      <Plain>{CONNECT.privacy}</Plain>
    </Group>
  )
}
