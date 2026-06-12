import React, { useState, useEffect, useRef, useCallback } from 'react'
import './style.css'
import { StartBatch, SubmitCaptcha, SaveZip } from '../wailsjs/go/main/App'
import { EventsOn, Quit, WindowMinimise, WindowToggleMaximise } from '../wailsjs/runtime/runtime'

// ─── Types ────────────────────────────────────────────────────────────────────
interface LogEntry {
  id: number
  level: 'info' | 'success' | 'error' | 'warn'
  msg: string
  time: string
}

interface ProgressPayload {
  done: number
  total: number
  failed: number
  current: string
}

interface CaptchaPayload {
  usn: string
  imgB64: string
}

interface DonePayload {
  zipPath: string
  done: number
  failed: number
}

type Phase = 'idle' | 'running' | 'captcha' | 'done'

let logId = 0
const now = () => new Date().toLocaleTimeString('en-IN', { hour12: false })

// ─── App ──────────────────────────────────────────────────────────────────────
export default function App() {
  // Config state
  const [usnPrefix, setUsnPrefix] = useState('1JS22CS')
  const [sem, setSem] = useState(3)
  const [vtuFolder, setVtuFolder] = useState('DJcbcs24')
  const [startNum, setStartNum] = useState('1')
  const [endNum, setEndNum] = useState('60')
  const [isOverride, setIsOverride] = useState(false)

  // Runtime state
  const [phase, setPhase] = useState<Phase>('idle')
  const [progress, setProgress] = useState<ProgressPayload>({ done: 0, total: 0, failed: 0, current: '' })
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [captcha, setCaptcha] = useState<CaptchaPayload | null>(null)
  const [captchaInput, setCaptchaInput] = useState('')
  const [captchaSubmitting, setCaptchaSubmitting] = useState(false)
  const [done, setDone] = useState<DonePayload | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const logEndRef = useRef<HTMLDivElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const [dropdownOpen, setDropdownOpen] = useState(false)

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Auto-scroll log to bottom
  useEffect(() => { logEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [logs])

  const pushLog = useCallback((level: LogEntry['level'], msg: string) => {
    setLogs(prev => [...prev.slice(-200), { id: logId++, level, msg, time: now() }])
  }, [])

  // ─── Auto-compute VTU Folder based on acatrack logic ──────────────────────────
  useEffect(() => {
    if (isOverride) return

    // Extract 2-digit batch year from USN, e.g. "1JS22CS" -> 22
    const yearMatch = usnPrefix.match(/\d{2}/)
    if (!yearMatch) return

    const batchYear = 2000 + parseInt(yearMatch[0], 10)
    let session = ''
    let year = 0

    if (sem % 2 === 1) { // odd sem
      session = 'DJ'
      year = batchYear + Math.floor(sem / 2) + 1
    } else { // even sem
      session = 'JJE'
      year = batchYear + Math.floor(sem / 2)
    }

    const yearSuffix = String(year).slice(-2)
    setVtuFolder(`${session}cbcs${yearSuffix}`)
  }, [usnPrefix, sem, isOverride])

  // ─── Wails event listeners ─────────────────────────────────────────────────
  useEffect(() => {
    const offs = [
      EventsOn('scraper:progress', (p: ProgressPayload) => setProgress(p)),
      EventsOn('scraper:log', (e: { level: LogEntry['level']; msg: string }) => {
        pushLog(e.level, e.msg)
      }),
      EventsOn('scraper:captcha', (c: CaptchaPayload) => {
        setCaptcha(c)
        setCaptchaInput('')
        setPhase('captcha')
      }),
      EventsOn('scraper:done', (d: DonePayload) => {
        setDone(d)
        setPhase('done')
        pushLog('success', `Batch complete — ${d.done} fetched, ${d.failed} failed`)
      }),
    ]
    return () => offs.forEach(off => off())
  }, [pushLog])

  // ─── Handlers ─────────────────────────────────────────────────────────────
  const handleStart = async () => {
    setError('')
    setLogs([])
    setDone(null)
    setProgress({ done: 0, total: 0, failed: 0, current: '' })
    const s = parseInt(startNum, 10)
    const e = parseInt(endNum, 10)
    if (!vtuFolder || !usnPrefix || isNaN(s) || isNaN(e) || s > e) {
      setError('Please fill in all fields correctly.')
      return
    }
    setPhase('running')
    pushLog('info', `Starting batch: ${usnPrefix}${String(s).padStart(3,'0')} → ${usnPrefix}${String(e).padStart(3,'0')}`)
    try {
      await StartBatch(vtuFolder, usnPrefix, s, e)
    } catch (err: unknown) {
      setError(String(err))
      setPhase('idle')
    }
  }

  const handleCaptchaSubmit = async () => {
    if (!captchaInput.trim()) return
    setCaptchaSubmitting(true)
    try {
      await SubmitCaptcha(captchaInput.trim())
    } finally {
      setCaptchaSubmitting(false)
      setCaptcha(null)
      setPhase('running')
    }
  }

  const handleSaveZip = async () => {
    setSaving(true)
    try {
      const dest = await SaveZip()
      if (dest) pushLog('success', `ZIP saved to: ${dest}`)
    } catch (err) {
      pushLog('error', `Save failed: ${err}`)
    } finally {
      setSaving(false)
    }
  }

  // ─── Derived ───────────────────────────────────────────────────────────────
  const pct = progress.total > 0 ? Math.round(((progress.done + progress.failed) / progress.total) * 100) : 0
  const isComplete = phase === 'done'
  const isRunning = phase === 'running' || phase === 'captcha'

  // ─── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-screen overflow-hidden bg-bg-primary text-text-primary">

      {/* Header */}
      <header className="header flex items-center gap-3 px-6 h-14 bg-bg-secondary border-b border-border-custom shrink-0 relative overflow-hidden before:content-[''] before:absolute before:inset-0 before:bg-gradient-to-r before:from-accent-glow before:to-transparent before:pointer-events-none">
        <div className="window-controls flex gap-2 mr-2 items-center">
          <div className="w-3 h-3 rounded-full cursor-pointer transition-transform duration-150 hover:scale-110 hover:brightness-110 bg-[#ff5f56]" onClick={() => Quit()} title="Close" />
          <div className="w-3 h-3 rounded-full cursor-pointer transition-transform duration-150 hover:scale-110 hover:brightness-110 bg-[#ffbd2e]" onClick={() => WindowMinimise()} title="Minimize" />
          <div className="w-3 h-3 rounded-full cursor-pointer transition-transform duration-150 hover:scale-110 hover:brightness-110 bg-[#27c93f]" onClick={() => WindowToggleMaximise()} title="Maximize" />
        </div>
        <div className="w-7 h-7 rounded-sm bg-gradient-to-br from-accent to-[#a78bfa] flex items-center justify-center text-sm shrink-0">🎓</div>
        <div>
          <div className="font-bold text-[15px] tracking-tight">VTU Result Scraper</div>
          <div className="text-xs text-text-muted">acatrack · PDF Batch Generator</div>
        </div>
        <div className="header-badge ml-auto text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-accent-glow text-accent-hover border border-border-active tracking-wider">
          {phase === 'idle' ? 'READY' : phase === 'done' ? 'DONE' : 'RUNNING'}
        </div>
      </header>

      <div className="flex-1 flex gap-0 overflow-hidden">

        {/* ── Left Config Panel ── */}
        <aside className="w-[360px] shrink-0 bg-bg-secondary border-r border-border-custom flex flex-col overflow-hidden">
          <div className="flex-1 p-5 overflow-y-auto flex flex-col gap-5">

            {/* Exam Details */}
            <div>
              <div className="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-2.5">Exam Details</div>
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-col gap-1.5" ref={dropdownRef}>
                  <label className="text-xs font-medium text-text-secondary">Semester</label>
                  <div className="relative w-full">
                    <div
                      className={`bg-bg-card border rounded-sm text-text-primary px-3 py-2 text-sm cursor-pointer flex justify-between items-center transition-all duration-150 select-none ${dropdownOpen ? 'border-border-active shadow-[0_0_0_3px_rgba(99,102,241,0.25)]' : 'border-border-custom hover:border-text-muted'} ${isRunning ? 'opacity-50 cursor-not-allowed' : ''}`}
                      onClick={() => !isRunning && setDropdownOpen(!dropdownOpen)}
                    >
                      <span>Semester {sem}</span>
                      <span className={`w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[5px] border-t-text-secondary transition-transform duration-150 ${dropdownOpen ? 'rotate-180' : ''}`} />
                    </div>
                    {dropdownOpen && !isRunning && (
                      <div className="absolute top-[calc(100%+4px)] left-0 w-full bg-bg-card border border-border-custom rounded-sm shadow-[0_10px_25px_rgba(0,0,0,0.45)] z-50 max-h-[240px] overflow-y-auto animate-[fadeSlideIn_0.15s_ease]">
                        {[1, 2, 3, 4, 5, 6, 7, 8].map(s => (
                          <div
                            key={s}
                            className={`px-3 py-2 text-sm cursor-pointer text-text-secondary transition-all duration-150 select-none text-left hover:bg-bg-card-hover hover:text-text-primary ${s === sem ? 'bg-accent-glow text-accent-hover font-semibold' : ''}`}
                            onClick={() => {
                              setSem(s)
                              setDropdownOpen(false)
                            }}
                          >
                            Semester {s}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-text-secondary flex justify-between">
                    <span>VTU Portal Folder</span>
                    <span
                      className={`text-[10px] cursor-pointer underline transition-colors duration-150 hover:text-accent ${isOverride ? 'text-accent-hover' : 'text-text-muted'}`}
                      onClick={() => setIsOverride(!isOverride)}
                    >
                      {isOverride ? '🔒 Auto-Calculate' : '🔓 Edit Folder'}
                    </span>
                  </label>
                  <input
                    type="text"
                    value={vtuFolder}
                    onChange={e => {
                      setVtuFolder(e.target.value)
                      setIsOverride(true)
                    }}
                    placeholder="e.g. DJcbcs24"
                    disabled={isRunning || !isOverride}
                    className={`bg-bg-card border rounded-sm text-text-primary px-3 py-2 text-sm w-full outline-none transition-all duration-150 focus:border-border-active focus:shadow-[0_0_0_3px_rgba(99,102,241,0.25)] placeholder:text-text-muted font-mono ${!isOverride ? 'opacity-75 bg-white/[0.03] cursor-not-allowed' : ''}`}
                  />
                </div>
              </div>
            </div>

            <div className="h-[1px] bg-border-custom" />

            {/* USN Range */}
            <div>
              <div className="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-2.5">USN Range</div>
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-text-secondary">USN Prefix</label>
                  <input
                    type="text" value={usnPrefix} onChange={e => setUsnPrefix(e.target.value)}
                    placeholder="e.g. 1JS22CS" disabled={isRunning}
                    className="bg-bg-card border border-border-custom rounded-sm text-text-primary px-3 py-2 text-sm w-full outline-none transition-all duration-150 focus:border-border-active focus:shadow-[0_0_0_3px_rgba(99,102,241,0.25)] placeholder:text-text-muted font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-text-secondary">Start №</label>
                    <input
                      type="number" value={startNum} onChange={e => setStartNum(e.target.value)} disabled={isRunning} min="1"
                      className="bg-bg-card border border-border-custom rounded-sm text-text-primary px-3 py-2 text-sm w-full outline-none transition-all duration-150 focus:border-border-active focus:shadow-[0_0_0_3px_rgba(99,102,241,0.25)] placeholder:text-text-muted"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-text-secondary">End №</label>
                    <input
                      type="number" value={endNum} onChange={e => setEndNum(e.target.value)} disabled={isRunning} min="1"
                      className="bg-bg-card border border-border-custom rounded-sm text-text-primary px-3 py-2 text-sm w-full outline-none transition-all duration-150 focus:border-border-active focus:shadow-[0_0_0_3px_rgba(99,102,241,0.25)] placeholder:text-text-muted"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="h-[1px] bg-border-custom" />

            {/* Progress */}
            {(isRunning || isComplete) && (
              <div className="flex flex-col gap-2">
                <div className="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-2.5">Progress</div>
                <div className="flex justify-between items-center">
                  <span className="text-xs text-text-secondary font-medium">
                    {isComplete ? 'Complete' : `${progress.done + progress.failed} / ${progress.total}`}
                  </span>
                  <span className="text-sm font-bold text-accent-hover">{pct}%</span>
                </div>
                <div className="h-1.5 bg-bg-card rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ease-out ${isComplete ? 'bg-gradient-to-r from-success to-[#34d399] shadow-[0_0_12px_rgba(34,211,160,0.3)]' : 'bg-gradient-to-r from-accent to-accent-hover shadow-[0_0_12px_rgba(99,102,241,0.25)]'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {progress.current && (
                  <div className="bg-bg-card border border-border-active rounded-sm px-3 py-2 font-mono text-xs text-accent-hover flex items-center gap-2">
                    <span className="text-text-muted text-[10px] uppercase tracking-wider">Now</span>
                    <span>{progress.current}</span>
                  </div>
                )}
              </div>
            )}

            {/* Completion banner */}
            {isComplete && done && (
              <div className="bg-success-bg border border-[rgba(34,211,160,0.2)] rounded-md p-4 flex flex-col gap-3">
                <div className="font-bold text-xs text-success flex items-center gap-2">
                  ✓ Batch Complete
                </div>
                <div className="font-mono text-[10px] text-text-muted break-all px-2 py-1.5 bg-bg-primary rounded-sm">{done.zipPath}</div>
                <button
                  className="flex items-center justify-center gap-2 px-[18px] py-2.5 rounded-sm font-semibold text-xs cursor-pointer border-none outline-none transition-all duration-150 w-full bg-gradient-to-br from-[#059669] to-success text-white shadow-[0_2px_16px_rgba(34,211,160,0.2)] hover:not-disabled:-translate-y-0.5 disabled:opacity-40 disabled:cursor-not-allowed"
                  onClick={handleSaveZip} disabled={saving}
                >
                  {saving ? <><div className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin shrink-0" /> Saving…</> : '💾 Save ZIP File'}
                </button>
              </div>
            )}

             {/* Error */}
            {error && (
              <div className="text-danger bg-danger-bg border border-[rgba(248,113,113,0.15)] px-3.5 py-2.5 rounded-sm text-[12.5px] animate-[fadeSlideIn_0.2s_ease]">
                {error}
              </div>
            )}

            {/* Start / Reset */}
            <div className="mt-auto pt-2">
              {!isRunning && !isComplete && (
                <button
                  id="btn-start"
                  className="flex items-center justify-center gap-2 px-[18px] py-2.5 rounded-sm font-semibold text-xs cursor-pointer border-none outline-none transition-all duration-150 w-full bg-gradient-to-br from-accent to-accent-hover text-white shadow-[0_2px_16px_rgba(99,102,241,0.25)] hover:not-disabled:-translate-y-0.5 hover:not-disabled:shadow-[0_4px_24px_rgba(99,102,241,0.25)] disabled:opacity-40 disabled:cursor-not-allowed"
                  onClick={handleStart}
                >
                  ▶ Start Scraping
                </button>
              )}
              {isRunning && (
                <button
                  className="flex items-center justify-center gap-2 px-[18px] py-2.5 rounded-sm font-semibold text-xs cursor-pointer border-none outline-none transition-all duration-150 w-full bg-bg-card border border-border-custom text-text-secondary disabled:opacity-40 disabled:cursor-not-allowed"
                  disabled
                >
                  <div className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin shrink-0" /> Scraping Batch…
                </button>
              )}
              {isComplete && (
                <button
                  className="flex items-center justify-center gap-2 px-[18px] py-2.5 rounded-sm font-semibold text-xs cursor-pointer border outline-none transition-all duration-150 w-full bg-transparent text-text-secondary border-border-custom hover:not-disabled:bg-bg-card hover:not-disabled:text-text-primary disabled:opacity-40 disabled:cursor-not-allowed"
                  onClick={() => { setPhase('idle'); setDone(null); setLogs([]) }}
                >
                  ↩ New Batch
                </button>
              )}
            </div>

          </div>
        </aside>

        {/* ── Right Feed Panel ── */}
        <section className="flex-1 flex flex-col overflow-hidden">
          <div className="px-5 py-4 border-b border-border-custom flex items-center gap-2.5">
            <div
              className={`w-2 h-2 rounded-full transition-all duration-300 ${
                phase === 'idle'
                  ? 'bg-text-muted'
                  : phase === 'done'
                  ? 'bg-success'
                  : 'bg-success shadow-[0_0_0_0_rgba(34,211,160,0.4)] animate-[pulse_1.5s_infinite]'
              }`}
            />
            <span className="font-semibold text-[13px] text-text-secondary tracking-wider uppercase">Activity Log</span>
            <span className="ml-auto text-[11px] text-text-muted">
              {logs.length} entries
            </span>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-1 font-mono text-xs">
            {logs.length === 0 && (
              <div className="text-text-muted py-6 text-center">
                Waiting to start…
              </div>
            )}
            {logs.map(entry => (
              <div
                key={entry.id}
                className={`px-2.5 py-1.5 rounded-sm flex gap-2.5 items-start animate-[fadeSlideIn_0.2s_ease] ${
                  entry.level === 'success'
                    ? 'text-success bg-success-bg'
                    : entry.level === 'error'
                    ? 'text-danger bg-danger-bg'
                    : entry.level === 'warn'
                    ? 'text-warning bg-warning-bg'
                    : 'text-text-secondary'
                }`}
              >
                <span className="text-text-muted text-[10px] whitespace-nowrap mt-0.5">{entry.time}</span>
                <span className="flex-1">{entry.msg}</span>
              </div>
            ))}
            <div ref={logEndRef} />
          </div>

          {/* Stats bar */}
          <div className="grid grid-cols-3 gap-[1px] bg-border-custom border-t border-border-custom shrink-0">
            <div className="bg-bg-secondary py-3 px-4 text-center">
              <div className="text-success text-[22px] font-bold tracking-tight tabular-nums">{progress.done}</div>
              <div className="text-[10px] text-text-muted uppercase tracking-wider mt-0.5">Fetched</div>
            </div>
            <div className="bg-bg-secondary py-3 px-4 text-center">
              <div className="text-danger text-[22px] font-bold tracking-tight tabular-nums">{progress.failed}</div>
              <div className="text-[10px] text-text-muted uppercase tracking-wider mt-0.5">Failed</div>
            </div>
            <div className="bg-bg-secondary py-3 px-4 text-center">
              <div className="text-accent-hover text-[22px] font-bold tracking-tight tabular-nums">{progress.total}</div>
              <div className="text-[10px] text-text-muted uppercase tracking-wider mt-0.5">Total</div>
            </div>
          </div>
        </section>
      </div>

      {/* ── CAPTCHA Modal ── */}
      {phase === 'captcha' && captcha && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-md flex items-center justify-center z-[100] animate-[fadeIn_0.15s_ease]">
          <div className="bg-bg-card border border-border-custom rounded-lg p-7 w-[360px] shadow-[0_24px_80px_rgba(0,0,0,0.6)] animate-[scaleIn_0.2s_cubic-bezier(0.34,1.56,0.64,1)]">
            <div className="flex items-center gap-2.5 mb-5">
              <div className="w-9 h-9 rounded-sm bg-warning-bg border border-[rgba(245,158,11,0.2)] flex items-center justify-center text-lg">🔐</div>
              <div>
                <div className="font-bold text-[15px]">CAPTCHA Required</div>
                <div className="text-xs text-text-muted mt-0.5 font-mono">{captcha.usn}</div>
              </div>
            </div>

            <div className="bg-white rounded-sm p-2 mb-4 flex items-center justify-center min-h-[64px]">
              {captcha.imgB64
                ? <img className="max-w-full h-auto block" src={`data:image/png;base64,${captcha.imgB64}`} alt="CAPTCHA" />
                : <span className="text-[#aaa] text-xs">Loading image…</span>
              }
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-text-secondary">Enter the text shown above</label>
              <input
                id="captcha-input"
                type="text"
                autoFocus
                value={captchaInput}
                onChange={e => setCaptchaInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleCaptchaSubmit()}
                placeholder="Type CAPTCHA here…"
                disabled={captchaSubmitting}
                className="bg-bg-card border border-border-custom rounded-sm text-text-primary px-3 py-2 text-sm w-full outline-none transition-all duration-150 focus:border-border-active focus:shadow-[0_0_0_3px_rgba(99,102,241,0.25)] placeholder:text-text-muted font-mono tracking-[2px] text-center text-[15px]"
              />
            </div>

            <div className="flex gap-2 mt-4">
              <button
                className="flex items-center justify-center gap-2 px-[18px] py-2.5 rounded-sm font-semibold text-xs cursor-pointer border outline-none transition-all duration-150 w-full bg-transparent text-text-secondary border-border-custom hover:not-disabled:bg-bg-card hover:not-disabled:text-text-primary disabled:opacity-40 disabled:cursor-not-allowed"
                onClick={() => { setCaptcha(null); setPhase('running'); SubmitCaptcha('__skip__') }}
              >
                Skip USN
              </button>
              <button
                id="btn-captcha-submit"
                className="flex items-center justify-center gap-2 px-[18px] py-2.5 rounded-sm font-semibold text-xs cursor-pointer border-none outline-none transition-all duration-150 w-full bg-gradient-to-br from-accent to-accent-hover text-white shadow-[0_2px_16px_rgba(99,102,241,0.25)] hover:not-disabled:-translate-y-0.5 hover:not-disabled:shadow-[0_4px_24px_rgba(99,102,241,0.25)] disabled:opacity-40 disabled:cursor-not-allowed"
                onClick={handleCaptchaSubmit}
                disabled={!captchaInput.trim() || captchaSubmitting}
              >
                {captchaSubmitting ? <><div className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin shrink-0" /> Submitting…</> : 'Submit →'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
