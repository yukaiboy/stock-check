import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * 全站 React 錯誤邊界：攔截執行期異常或 PWA 懶載入 chunk 失敗，避免白屏並提供一鍵恢復。
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || '發生未預期的介面錯誤',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Stock-Check ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-xl font-bold text-amber-400">
              !
            </div>
            <h1 className="text-base font-bold">畫面載入遇到暫時性異常</h1>
            <p className="text-xs leading-relaxed text-slate-400">
              可能是剛發佈新版本導致舊快取失效，或網路暫時中斷。您的自選股、持股紀錄與設定皆安全存於本機，點擊下方按鈕即可立即恢復。
            </p>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 font-mono text-[0.6875rem] text-slate-500 break-all">
              {this.state.errorMessage}
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-slate-950 transition hover:opacity-90"
            >
              重新整理並恢復畫面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
