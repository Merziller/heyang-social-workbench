/**
 * 禾杨推流工坊 · 实时 SSE 事件总线
 * 广播事件：agent_pulse, agent_handoff, job_progress, metric_update, relay_client_change, heartbeat
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

export const SSE_EVENT_TYPES = Object.freeze([
  'stage_pulse',
  'copilot_step',
  'agent_pulse',
  'agent_handoff',
  'job_progress',
  'metric_update',
  'relay_client_change',
  'heartbeat',
])

export class SseBus {
  constructor({ heartbeatMs = 15000, maxHistory = 60 } = {}) {
    this.clients = new Set()
    this.history = []
    this.maxHistory = maxHistory
    this.seq = 0
    this.heartbeatMs = heartbeatMs
    this._timer = setInterval(() => {
      if (this.clients.size > 0) {
        this.emit('heartbeat', {
          clients: this.clients.size,
          ts: new Date().toISOString(),
        })
      }
    }, this.heartbeatMs)
    if (typeof this._timer.unref === 'function') {
      this._timer.unref()
    }
  }

  emit(eventType, payload = {}) {
    this.seq += 1
    const envelope = {
      id: this.seq,
      event: eventType,
      ts: new Date().toISOString(),
      data: payload,
    }
    if (eventType !== 'heartbeat') {
      this.history.push(envelope)
      if (this.history.length > this.maxHistory) {
        this.history.shift()
      }
    }

    const frame = `id: ${envelope.id}\nevent: ${eventType}\ndata: ${JSON.stringify(envelope)}\n\n`
    for (const res of [...this.clients]) {
      try {
        if (!res.writableEnded) {
          res.write(frame)
        } else {
          this.clients.delete(res)
        }
      } catch {
        this.clients.delete(res)
      }
    }
    return envelope
  }

  attach(req, res, { initialSnapshot = null } = {}) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    res.write(': connected to Heyang Social CLI Workbench SSE\n\n')
    this.clients.add(res)

    if (initialSnapshot) {
      const initFrame = `id: ${this.seq}\nevent: heartbeat\ndata: ${JSON.stringify({
        id: this.seq,
        event: 'heartbeat',
        ts: new Date().toISOString(),
        data: {
          connected: true,
          clients: this.clients.size,
          snapshot: initialSnapshot,
        },
      })}\n\n`
      res.write(initFrame)
    }

    const lastEventId = Number(req.headers['last-event-id'] || 0)
    if (lastEventId > 0) {
      for (const item of this.history) {
        if (item.id > lastEventId) {
          res.write(`id: ${item.id}\nevent: ${item.event}\ndata: ${JSON.stringify(item)}\n\n`)
        }
      }
    }

    const cleanup = () => {
      this.clients.delete(res)
    }
    req.on('close', cleanup)
    res.on('close', cleanup)
    res.on('error', cleanup)
  }

  getRecentEvents(limit = 20) {
    return this.history.slice(-Math.max(1, Math.min(limit, this.maxHistory)))
  }

  close() {
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
    for (const res of [...this.clients]) {
      try {
        res.end()
      } catch {}
    }
    this.clients.clear()
  }
}
