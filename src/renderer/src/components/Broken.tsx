import { Component, type ReactNode } from 'react'
import { noteBroken } from '../problems'

/** What the window shows when drawing it failed, in place of nothing at all. */
export class Broken extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError(): { broken: boolean } {
    return { broken: true }
  }
  componentDidCatch(error: unknown): void {
    noteBroken(error)
  }
  render(): ReactNode {
    if (!this.state.broken) return this.props.children
    return (
      <main className="broken drag" role="alert">
        <h1 className="t-title">Something went wrong</h1>
        <p>The window stopped working. Reload it to go on.</p>
        <p className="field-note">Settings, Problems says where it happened, unless the list is switched off.</p>
        <button className="tw-btn tw-btn-primary no-drag" onClick={() => void window.twilight.reloadWindow()}>
          Reload
        </button>
      </main>
    )
  }
}
