'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { descriptionLimit } from '../lib/prompt'
import { drawingMoods, isDrawingMood, type DrawingMood } from '../lib/drawing-mood'
import { referenceFileError, referenceSizeLimit, referenceTypes } from '../lib/reference'
import { sampleDescription } from '../lib/live-example'
import { liveQueueKey, liveQueueLimit, queueActions, readLiveQueue } from '../lib/live-queue'
import { drawingDurations, eraseDurationMs, liveDrawingKey, parseInk, parsePaintMasks, parseStrokes, parseViewerName, readLiveDrawing, viewerNameLimit, type LiveDrawing } from '../lib/strokes'

export default function ControlRoom() {
  const [description, setDescription] = useState('')
  const [mood, setMood] = useState<DrawingMood>('default')
  const [viewerName, setViewerName] = useState('')
  const [seconds, setSeconds] = useState<number>(drawingDurations[0])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [idea, setIdea] = useState('')
  const [hasDrawing, setHasDrawing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [shareUrl, setShareUrl] = useState('')
  const [exportMessage, setExportMessage] = useState('')
  const [queue, setQueue] = useState<string[]>([])
  const [queueUsername, setQueueUsername] = useState('')
  const [queueAction, setQueueAction] = useState<keyof typeof queueActions>('avatar')
  const queueNeedsComment = queueAction === 'comment' || queueAction === 'combined'
  const [queueComment, setQueueComment] = useState('')
  const [queueMessage, setQueueMessage] = useState('')
  const [reference, setReference] = useState<{ file: File; preview: string }>()
  const referenceInput = useRef<HTMLInputElement>(null)
  const shareInput = useRef<HTMLInputElement>(null)
  const pending = useRef(false)
  const exportPending = useRef(false)

  const preview = reference?.preview
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  useEffect(() => {
    const sync = () => {
      try {
        setQueue(readLiveQueue(localStorage.getItem(liveQueueKey)))
      } catch {
        setQueueMessage('Không đọc được danh sách chờ đã lưu.')
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === liveQueueKey || event.key === null) sync()
    }
    sync()
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    const syncDrawing = () => {
      try {
        const drawing = readLiveDrawing(localStorage.getItem(liveDrawingKey))
        setHasDrawing(Boolean(drawing && drawing.eraseStartedAt === undefined))
      } catch {
        setHasDrawing(false)
      }
    }
    syncDrawing()
    const onStorage = (event: StorageEvent) => {
      if (event.key === liveDrawingKey || event.key === null) {
        syncDrawing()
        setShareUrl('')
        setExportMessage('')
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  function updateQueue(change: (current: string[]) => string[]) {
    try {
      const current = readLiveQueue(localStorage.getItem(liveQueueKey))
      const updated = change(current)
      const next = updated.join('\n')
      if (next.length > liveQueueLimit) {
        setQueueMessage('Danh sách đã đầy. Hãy xóa các yêu cầu đã hoàn thành.')
        return false
      }
      if (next) localStorage.setItem(liveQueueKey, next)
      else localStorage.removeItem(liveQueueKey)
      setQueue(updated)
      setQueueMessage(next ? 'Đã cập nhật danh sách trên màn hình live.' : 'Đã xóa danh sách trên màn hình live.')
      return true
    } catch {
      setQueueMessage('Không lưu được danh sách. Kiểm tra quyền lưu dữ liệu của trình duyệt.')
      return false
    }
  }

  function addQueueEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const username = queueUsername.trim().replace(/^@+/, '').trim()
    if (!username || /[\s@:]/.test(username)) {
      setQueueMessage('Nhập username liền nhau, ví dụ imhannee.')
      return
    }
    const comment = queueComment.trim().replace(/\s+/g, ' ')
    if (queueNeedsComment && !comment) {
      setQueueMessage('Hãy nhập bình luận cần vẽ.')
      return
    }
    let action = queueActions[queueAction]
    if (queueAction === 'comment') action = comment
    if (queueAction === 'combined') {
      action = 'Sử dụng avatar, vẽ ' + (comment.replace(/^vẽ\s+/iu, '') || comment)
    }
    if (updateQueue(current => [...current, `@${username}: ${action}`])) {
      setQueueUsername('')
      setQueueComment('')
    }
  }

  function selectReference(file?: File) {
    if (!file) return
    if (!referenceTypes.includes(file.type) || !file.size || file.size > referenceSizeLimit) {
      setError(referenceFileError)
      removeReference()
      return
    }
    setReference({ file, preview: URL.createObjectURL(file) })
    setError('')
  }

  function removeReference() {
    setReference(undefined)
    if (referenceInput.current) referenceInput.current.value = ''
  }

  function sendDrawing(layers: Pick<LiveDrawing, 'strokes' | 'ink' | 'color' | 'paintStrokes' | 'paintMasks'>, sample: boolean) {
    localStorage.setItem(liveDrawingKey, JSON.stringify({
      id: crypto.randomUUID(),
      startedAt: Date.now(),
      seconds,
      ...layers,
      viewerName: sample ? undefined : parseViewerName(viewerName),
    }))
    setHasDrawing(true)
    setShareUrl('')
    setExportMessage('')
    setError('')
    setStatus(sample ? 'Đã gửi bài vẽ mẫu sang màn hình live.' : 'Đã gửi nét vẽ sang màn hình live.')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!description.trim() && !reference) return
    await requestDrawing(false)
  }

  async function requestDrawing(sample: boolean) {
    if (pending.current || exportPending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    setStatus('')
    setIdea('')
    try {
      const body = reference && !sample ? new FormData() : undefined
      if (body && reference) {
        body.append('description', description.trim())
        body.append('reference', reference.file)
        body.append('mood', mood)
      }
      const response = await fetch('/api/draw', {
        method: 'POST',
        headers: body ? undefined : { 'Content-Type': 'application/json' },
        body: body ?? JSON.stringify(sample ? { sample: true } : { description: description.trim(), mood }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error || 'Chưa nhận được nét vẽ.')
        return
      }
      const strokes = parseStrokes(data.strokes)
      const ink = parseInk(data.ink)
      if (!strokes || !ink) {
        setError('Nét vẽ chưa hợp lệ. Hãy thử lại.')
        return
      }
      sendDrawing({
        strokes, ink, color: parseInk(data.color),
        paintStrokes: parseStrokes(data.paintStrokes, 96), paintMasks: parsePaintMasks(data.paintMasks),
      }, sample)
      if (!sample && typeof data.idea === 'string') setIdea(data.idea)
    } catch {
      setError('Không thể gửi nét vẽ. Kiểm tra kết nối và quyền lưu dữ liệu của trình duyệt.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function clearDrawing() {
    try {
      const drawing = readLiveDrawing(localStorage.getItem(liveDrawingKey))
      if (!drawing || drawing.eraseStartedAt !== undefined) return
      const eraseStartedAt = Date.now()
      localStorage.setItem(liveDrawingKey, JSON.stringify({ ...drawing, eraseStartedAt }))
      setHasDrawing(false)
      setShareUrl('')
      setExportMessage('')
      setError('')
      setIdea('')
      setStatus('Đang tẩy tranh trên màn hình live…')
      window.setTimeout(() => {
        try {
          const current = readLiveDrawing(localStorage.getItem(liveDrawingKey))
          if (current?.id !== drawing.id || current.eraseStartedAt !== eraseStartedAt) return
          localStorage.removeItem(liveDrawingKey)
          setStatus('Đã xóa bảng trên màn hình live.')
        } catch {
          setError('Không thể cập nhật trạng thái lưu của bảng vẽ.')
        }
      }, eraseDurationMs)
    } catch {
      setError('Trình duyệt đang chặn lưu dữ liệu cần để kết nối hai cửa sổ.')
    }
  }

  async function exportDrawing() {
    if (exportPending.current) return
    exportPending.current = true
    setExporting(true)
    setShareUrl('')
    setExportMessage('')
    try {
      const drawing = readLiveDrawing(localStorage.getItem(liveDrawingKey))
      if (!drawing || drawing.eraseStartedAt !== undefined) {
        setHasDrawing(false)
        setExportMessage('Hãy tạo tranh trước khi xuất.')
        return
      }
      const response = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...drawing, paintMasks: undefined }),
      })
      if (!response.ok) {
        const result = await response.json()
        setExportMessage(result.error || 'Chưa xuất được tranh.')
        return
      }
      if (response.headers.get('content-type')?.startsWith('image/png')) {
        const downloadUrl = URL.createObjectURL(await response.blob())
        const link = document.createElement('a')
        link.href = downloadUrl
        link.download = 've-vui.png'
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 30_000)
        setExportMessage('Dịch vụ chia sẻ chưa trả link. Đã gửi file PNG xuống máy bạn.')
        return
      }
      const { url } = await response.json()
      if (readLiveDrawing(localStorage.getItem(liveDrawingKey))?.id !== drawing.id) return
      setShareUrl(url)
      setExportMessage('Link đã sẵn sàng.')
    } catch {
      setExportMessage('Chưa xuất được tranh. Hãy thử lại.')
    } finally {
      exportPending.current = false
      setExporting(false)
    }
  }

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setExportMessage('Đã sao chép link.')
    } catch {
      shareInput.current?.select()
      setExportMessage('Link đã được chọn để bạn sao chép.')
    }
  }

  return (
    <main className="control-room">
      <header className="control-header">
        <strong>Vẽ Vui</strong>
        <a className="open-live" href="/live" target="_blank" rel="noopener">Mở màn hình live ↗</a>
      </header>
      <div className="operator-grid">
        <section aria-labelledby="title">
          <h1 id="title">Bảng điều khiển</h1>
          <p className="intro">Nhập bình luận hoặc chọn ảnh tham chiếu để vẽ trên màn hình live.</p>
          <form onSubmit={submit}>
            <label htmlFor="viewer-name">Tên người xem (tùy chọn)</label>
            <input id="viewer-name" type="text" value={viewerName} disabled={busy}
              onChange={event => setViewerName(event.target.value)}
              maxLength={viewerNameLimit} placeholder="Tên dùng để ký tranh" />
            <label htmlFor="description">Mô tả từ bình luận</label>
            <textarea id="description" value={description} disabled={busy}
              onChange={event => setDescription(event.target.value)}
              maxLength={descriptionLimit} placeholder={sampleDescription} rows={4} />
            <div className="reference-field">
              <label htmlFor="reference">Ảnh tham chiếu</label>
              <p id="reference-help">Gửi ảnh riêng hoặc nhập “Vẽ ảnh đính kèm” để giữ nguyên cảnh và cách điệu cho vui. Chỉ mô tả thêm khi bạn muốn thay đổi một chi tiết. JPG, PNG hoặc WebP, tối đa 4 MB.</p>
              <input ref={referenceInput} id="reference" type="file" accept={referenceTypes.join(',')}
                disabled={busy} aria-describedby="reference-help"
                onChange={event => selectReference(event.target.files?.[0])} />
              {reference && (
                <div className="reference-preview">
                  {/* A temporary browser URL previews the selected local file. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={reference.preview} alt="Ảnh tham chiếu đã chọn" />
                  <span>{reference.file.name}</span>
                  <button type="button" disabled={busy} onClick={removeReference}>Bỏ ảnh</button>
                </div>
              )}
            </div>
            <label className="drawing-mood" htmlFor="drawing-mood">Phong cách vẽ
              <select id="drawing-mood" value={mood} disabled={busy}
                onChange={event => { if (isDrawingMood(event.target.value)) setMood(event.target.value) }}>
                {Object.entries(drawingMoods).map(([value, { label }]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <div className="form-footer">
              <label htmlFor="seconds">Thời lượng vẽ
                <select id="seconds" value={seconds} onChange={event => setSeconds(Number(event.target.value))} disabled={busy}>
                  {drawingDurations.map(duration => (
                    <option key={duration} value={duration}>{duration} giây</option>
                  ))}
                </select>
              </label>
              <span className="count">{description.length}/{descriptionLimit}</span>
            </div>
            <button className="draw" disabled={busy || exporting || (!description.trim() && !reference)}>{busy ? 'Đang chuẩn bị tranh…' : 'Vẽ trên màn hình live'}</button>
          </form>
          {error && <p className="error" role="alert">{error}</p>}
          <p role="status">{busy ? 'Màn hình phát giữ nguyên cho đến khi có nét mới.' : status}</p>
          {idea && <p className="sketch-idea"><strong>Ý tưởng vẽ</strong> {idea}</p>}
        </section>
        <aside className="rehearsal">
          <form className="queue-editor" onSubmit={addQueueEntry}>
            <h2>Danh sách chờ</h2>
            <label htmlFor="queue-username">Username</label>
            <input id="queue-username" value={queueUsername} required maxLength={viewerNameLimit}
              autoCapitalize="none" spellCheck={false} placeholder="imhannee"
              onChange={event => setQueueUsername(event.target.value)} />
            <label htmlFor="queue-action">Kiểu vẽ</label>
            <select id="queue-action" value={queueAction}
              onChange={event => setQueueAction(event.target.value as keyof typeof queueActions)}>
              {Object.entries(queueActions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {queueNeedsComment && (
              <>
                <label htmlFor="queue-comment">Bình luận cần vẽ</label>
                <textarea id="queue-comment" value={queueComment} required maxLength={descriptionLimit} rows={2}
                  onChange={event => setQueueComment(event.target.value)} />
              </>
            )}
            <button type="submit">Thêm vào danh sách live</button>
            {queueMessage && <p role="status">{queueMessage}</p>}
            {queue.length > 0 && (
              <ul className="queue-entries">
                {queue.map((line, index) => (
                  <li key={index}>
                    <span>{line}</span>
                    <button type="button" aria-label={`Xóa ${line}`}
                      onClick={() => updateQueue(current => current.filter((entry, i) => i !== index || entry !== line))}>Xóa</button>
                  </li>
                ))}
              </ul>
            )}
          </form>
          <h2>Chạy thử hai màn hình</h2>
          <ol>
            <li>Mở màn hình live và kéo cửa sổ đó sang màn hình dùng để phát.</li>
            <li>Bấm <strong>Chạy bài vẽ mẫu</strong> để xem chú chó gặm dép được vẽ nét rồi lên màu.</li>
            <li>Trong phần mềm phát, đặt canvas dọc 9:16 và lấy vùng khung giấy từ cửa sổ live.</li>
          </ol>
          <div className="actions">
            <button type="button" disabled={busy || exporting} onClick={() => requestDrawing(true)}>Chạy bài vẽ mẫu</button>
            <button type="button" disabled={!hasDrawing || busy || exporting} onClick={clearDrawing}>Xóa bảng</button>
          </div>
          <section className="export-drawing" aria-label="Chia sẻ tranh">
            <button type="button" disabled={!hasDrawing || busy || exporting} onClick={exportDrawing}>
              {exporting ? 'Đang tạo link…' : 'Xuất ảnh & tạo link'}
            </button>
            <p>PNG nền kem trơn. Ai có link tmpfiles.org đều tải được ảnh trong 48 giờ.</p>
            {shareUrl && (
              <div className="export-link">
                <label htmlFor="share-link">Link tải ảnh</label>
                <input id="share-link" ref={shareInput} value={shareUrl} readOnly onFocus={event => event.target.select()} />
                <div className="actions">
                  <button type="button" onClick={copyShareLink}>Sao chép link</button>
                  <a href={shareUrl} target="_blank" rel="noopener noreferrer">Mở trang tải</a>
                </div>
              </div>
            )}
            {exportMessage && <p role="status">{exportMessage}</p>}
          </section>
        </aside>
      </div>
    </main>
  )
}
