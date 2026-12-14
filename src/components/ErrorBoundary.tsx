import React from 'react';
import { reportError } from '../usage/errors';
import { ArrowClockwise, Warning } from '@phosphor-icons/react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let displayMsg = 'حدث خطأ غير متوقع في الاتصال بالديوانية.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed?.error?.includes('Missing or insufficient permissions')) {
        displayMsg = 'لا تملك صلاحية تنفيذ هذه العملية أو تم تحديث الجلسة.';
      } else if (parsed?.error) {
        displayMsg = parsed.error;
      }
    } catch {
      if (error.message) displayMsg = error.message;
    }
    return { hasError: true, message: displayMsg };
  }

  componentDidCatch(error: Error) {
    console.error('Al-Imara ErrorBoundary:', error);
    reportError(error, 'شاشة الخطأ');
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#140C07] p-6 text-center" dir="rtl">
          <div className="w-full max-w-md rounded-3xl border border-[#D4AF37]/30 bg-[#1E130C] p-6 shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#8B1E1E]/30 text-[#F3D98B]">
              <Warning weight="duotone" className="h-7 w-7 text-[#D4AF37]" />
            </div>
            <h2 className="mt-4 font-display text-xl font-bold text-[#F7EFE4]">
              عذراً، تعذر إتمام العملية
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#B9A590]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#D4AF37] px-4 py-3 text-sm font-bold text-[#1A110B]"
            >
              <ArrowClockwise weight="duotone" className="h-4 w-4 text-[#1A110B]" />
              <span>إعادة تحميل الديوانية</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
