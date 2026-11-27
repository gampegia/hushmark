// Entry of the capture window (second renderer page, capture.html).
import '../styles.css'
import './capture.css'
import type { CaptureApi } from '../../../shared/api'
import { CaptureView } from './capture-view'

const api = (window as unknown as { capture: CaptureApi }).capture
const view = new CaptureView(document.getElementById('capture')!, api)
api.onShow((s) => view.show(s))
