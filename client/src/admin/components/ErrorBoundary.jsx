import { Component } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

// Catches a drawing error so that one broken part shows a message instead of a blank white page.
// `resetKey` (for example the page address) clears the error when it changes; `onReset` runs before retrying.
export default class ErrorBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error(`[${this.props.label || "page"}]`, error, info?.componentStack); }
  componentDidUpdate(previous) { if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null }); }
  retry = () => { this.props.onReset?.(); this.setState({ error: null }); };
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { label = "This part", fullPage = false, resetLabel = "Try again" } = this.props;
    const box = <div role="alert" className={`rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-900 ${fullPage ? "mx-auto mt-10 max-w-xl" : ""}`}>
      <p className="flex items-center gap-2 text-base font-black"><AlertTriangle className="h-5 w-5 shrink-0" />{label} could not be shown</p>
      <p className="mt-2 text-sm">Something unexpected happened, but the rest of the page is fine. Your work has not been lost.</p>
      <p className="mt-2 break-words rounded-lg bg-white/70 p-2 font-mono text-xs text-amber-950">{String(error?.message || error).slice(0, 300)}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={this.retry} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-amber-600 px-4 text-sm font-black text-white hover:bg-amber-700"><RotateCcw className="h-4 w-4" />{resetLabel}</button>
        {fullPage && <button type="button" onClick={() => window.location.reload()} className="min-h-10 rounded-xl border border-amber-300 bg-white px-4 text-sm font-black text-amber-900 hover:bg-amber-100">Reload the page</button>}
      </div>
      <p className="mt-2 text-xs text-amber-800">If this keeps happening, send a screenshot of this message to the support team.</p>
    </div>;
    return box;
  }
}
