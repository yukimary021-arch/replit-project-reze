import { useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import {
  useConnectBot, useDisconnectBot, useGetBotStatus, useGetDashboardSession,
  useLoginDashboard, useLogoutDashboard, useResetBotSession, useRestartBotConnection,
  getGetBotStatusQueryKey, getGetDashboardSessionQueryKey,
} from '@workspace/api-client-react';
import type { BotStatus } from '@workspace/api-client-react';
import { QRCodeSVG } from 'qrcode.react';
import { io } from 'socket.io-client';
import {
  Activity, AlertCircle, ArrowLeft, Check, ChevronLeft, CircleHelp, Clock3,
  KeyRound, LogOut, RotateCcw, ShieldCheck, Smartphone,
  Sparkles, Wifi, WifiOff, X,
} from 'lucide-react';

const queryClient = new QueryClient();

function errorText(error: unknown) {
  if (!error) return '';
  if (typeof error === 'object' && error && 'message' in error) return String(error.message);
  return 'تعذر إكمال العملية. حاول مرة أخرى.';
}

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${days ? `${days} يوم، ` : ''}${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function LoginScreen({ onLogin, pending, error }: {
  onLogin: (password: string) => void; pending: boolean; error: string;
}) {
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  return (
    <main className="login-shell" dir="rtl">
      <div className="login-art" aria-hidden="true">
        <img src="/reze-reference.jpeg" alt="" />
        <div className="art-shade" />
        <span className="art-caption">مَساحة خاصة · 𝑅𝐸𝑍𝐸</span>
      </div>
      <section className="login-panel">
        <div className="login-brand">
          <div className="brand-mark"><Sparkles size={22} strokeWidth={1.4} /></div>
          <div><span className="brand-en">𝑅𝐸𝑍𝐸 BOT</span><small>غرفة التحكم الخاصة</small></div>
        </div>
        <div className="login-copy">
          <span className="eyebrow"><span className="eyebrow-line" /> وصول آمن</span>
          <h1>أهلاً بعودتك<br /><em>إلى غرفة التحكم.</em></h1>
          <p>أدخل كلمة المرور للمتابعة إلى لوحة اتصال 𝑅𝐸𝑍𝐸.</p>
        </div>
        <form className="login-form" onSubmit={(event) => { event.preventDefault(); onLogin(password); }}>
          <label htmlFor="dashboard-password">كلمة المرور</label>
          <div className="password-field">
            <KeyRound size={18} />
            <input id="dashboard-password" data-testid="input-password" type={visible ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="أدخل كلمة المرور" required autoFocus />
            <button type="button" className="field-quiet" onClick={() => setVisible((v) => !v)} aria-label={visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'} data-testid="toggle-password">{visible ? 'إخفاء' : 'إظهار'}</button>
          </div>
          {error && <p className="form-error" role="alert" data-testid="text-login-error"><AlertCircle size={16} />{error}</p>}
          <button className="primary-button login-submit" type="submit" disabled={pending || !password} data-testid="button-login">
            {pending ? <><span className="button-loader" /> جارٍ التحقق...</> : <>دخول آمن <ArrowLeft size={17} /></>}
          </button>
        </form>
        <div className="login-foot"><ShieldCheck size={16} /><span>جلسة خاصة · لا تشارك بيانات الدخول</span><span className="login-foot-dot" /> 𝑅𝐸𝑍𝐸 CONTROL</div>
      </section>
    </main>
  );
}

function Dashboard({ csrfToken, onLogout, logoutPending, logoutError }: {
  csrfToken: string | null; onLogout: () => void; logoutPending: boolean; logoutError: string;
}) {
  const qc = useQueryClient();
  const [qr, setQr] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [now, setNow] = useState(Date.now());
  const csrfRequest = useMemo(() => {
    const headers: Record<string, string> = {};
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    return { headers };
  }, [csrfToken]);
  const statusQuery = useGetBotStatus({ query: { queryKey: getGetBotStatusQueryKey(), refetchInterval: 30000, retry: 1 } });
  const connect = useConnectBot({ request: csrfRequest });
  const disconnect = useDisconnectBot({ request: csrfRequest });
  const reset = useResetBotSession({ request: csrfRequest });
  const restart = useRestartBotConnection({ request: csrfRequest });
  const status = statusQuery.data as BotStatus | undefined;

  useEffect(() => {
    const socket = io({ path: '/api/socket.io', withCredentials: true, transports: ['websocket', 'polling'] });
    socket.on('bot:status', (incoming: BotStatus) => {
      if (incoming && typeof incoming.state === 'string') qc.setQueryData(getGetBotStatusQueryKey(), incoming);
    });
    socket.on('bot:qr', (payload: string | { qr?: string; data?: string }) => {
      const nextQr = typeof payload === 'string' ? payload : payload?.qr ?? payload?.data;
      if (typeof nextQr === 'string') setQr(nextQr);
    });
    return () => { socket.disconnect(); };
  }, [qc]);

  useEffect(() => {
    if (!status?.qrAvailable) setQr(null);
  }, [status?.qrAvailable]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshStatus = () => qc.invalidateQueries({ queryKey: getGetBotStatusQueryKey() });
  const run = (mutation: { mutate: (variables: void, options?: { onSuccess?: () => void }) => void }, done?: () => void) => {
    mutation.mutate(undefined, { onSuccess: () => { refreshStatus(); done?.(); } });
  };
  const connected = status?.state === 'connected';
  const stateName: Record<string, string> = {
    connected: 'متصل', disconnected: 'غير متصل', connecting: 'جارٍ الاتصال',
    restarting: 'إعادة تشغيل', needs_qr: 'بانتظار رمز QR', error: 'خطأ في الاتصال', blocked: 'محظور',
  };
  const state = status?.state ?? '';
  const uptime = status?.whatsappUptimeSeconds ?? 0;
  const liveUptime = connected && status?.lastConnectedAt
    ? Math.max(0, Math.floor((now - new Date(status.lastConnectedAt).getTime()) / 1000))
    : uptime;
  const mutationError = [connect.error, disconnect.error, reset.error, restart.error].map(errorText).find(Boolean);
  const busy = connect.isPending || disconnect.isPending || reset.isPending || restart.isPending;

  return (
    <main className="dashboard" dir="rtl">
      <header className="topbar">
        <div className="top-brand">
          <div className="brand-mark small"><Sparkles size={18} strokeWidth={1.4} /></div>
          <div className="top-brand-copy"><span className="brand-en">𝑅𝐸𝑍𝐸 BOT</span><span className="top-divider" /><span className="top-label">لوحة التحكم</span></div>
        </div>
        <div className="top-actions">
          <div className="secure-indicator"><span className="secure-pulse" /> اتصال آمن</div>
          <button className="icon-button logout-button" onClick={onLogout} disabled={logoutPending} aria-label="تسجيل الخروج" data-testid="button-logout"><LogOut size={17} /><span>خروج</span></button>
        </div>
      </header>

      <div className="dashboard-main">
        <div className="page-heading">
          <div>
            <div className="breadcrumb"><span>𝑅𝐸𝑍𝐸</span><ChevronLeft size={13} /><span>مركز الاتصال</span></div>
            <h1>حالة الاتصال</h1>
            <p>إدارة جلسة واتساب ومراقبة حالة البوت مباشرة.</p>
          </div>
          <div className="heading-stamp"><span className="stamp-star">✦</span><span>PRIVATE<br />CONTROL ROOM</span></div>
        </div>

        {logoutError && <div className="inline-error" role="alert"><AlertCircle size={17} />{logoutError}</div>}
        {mutationError && <div className="inline-error" role="alert" data-testid="text-action-error"><AlertCircle size={17} />{mutationError}</div>}

        {statusQuery.isLoading ? (
          <section className="status-skeleton" aria-label="جارٍ تحميل حالة الاتصال" data-testid="loading-status">
            <div className="skeleton skeleton-line wide" /><div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-box" /><div className="skeleton skeleton-line" />
          </section>
        ) : statusQuery.isError ? (
          <section className="unavailable-panel" data-testid="state-unavailable">
            <div className="unavailable-icon"><WifiOff size={25} /></div>
            <div><span className="eyebrow">تعذّر الوصول إلى الخدمة</span><h2>حالة الاتصال غير متاحة</h2><p>لم نتمكن من قراءة حالة بوت واتساب الآن. تحقق من اتصال الخادم ثم أعد المحاولة.</p></div>
            <button className="secondary-button" onClick={() => statusQuery.refetch()} data-testid="button-retry-status"><RotateCcw size={16} /> إعادة المحاولة</button>
          </section>
        ) : status ? (
          <>
            <section className={`hero-status ${connected ? 'is-connected' : state === 'error' || state === 'blocked' ? 'is-error' : ''}`} data-testid="status-connection">
              <div className="hero-glow" />
              <div className="hero-content">
                <div className="status-overline"><span className="status-orb" /> حالة واتساب المباشرة <span className="overline-rule" /></div>
                <div className="status-title-row">
                  <div><h2>{stateName[state] ?? 'حالة غير معروفة'}</h2><p>{connected ? 'جلسة 𝑅𝐸𝑍𝐸 تعمل وتستقبل الاتصالات.' : state === 'needs_qr' ? 'امسح رمز QR من تطبيق واتساب لربط الحساب.' : state === 'connecting' || state === 'restarting' ? 'يتم تجهيز الاتصال، ستتحدث الحالة تلقائياً.' : state === 'error' || state === 'blocked' ? 'راجع سجل الأحداث أدناه لمعرفة التفاصيل.' : 'ابدأ الاتصال لربط حساب واتساب الخاص بالبوت.'}</p></div>
                  <div className={`state-seal ${connected ? 'seal-live' : state === 'error' || state === 'blocked' ? 'seal-error' : ''}`}><span>{connected ? <Wifi size={22} /> : state === 'error' || state === 'blocked' ? <AlertCircle size={22} /> : <WifiOff size={22} />}</span><small>{connected ? 'LIVE' : state === 'connecting' || state === 'restarting' ? 'SYNC' : 'IDLE'}</small></div>
                </div>
                <div className="hero-divider" />
                <div className="hero-details">
                  <div className="hero-detail"><span className="detail-icon"><Smartphone size={16} /></span><div><small>الحساب المرتبط</small><strong data-testid="text-account">{status.accountName || status.phoneNumberMasked || 'لا يوجد حساب مرتبط'}</strong></div></div>
                  <div className="hero-detail"><span className="detail-icon"><Clock3 size={16} /></span><div><small>مدة الاتصال</small><strong dir="ltr" data-testid="text-uptime">{formatDuration(liveUptime)}</strong></div></div>
                  <div className="hero-detail"><span className="detail-icon"><Activity size={16} /></span><div><small>حالة الجلسة</small><strong>{status.sessionSaved ? 'الجلسة محفوظة' : 'لا توجد جلسة محفوظة'}</strong></div></div>
                </div>
              </div>
              <div className="hero-art" aria-hidden="true"><img src="/reze-reference.jpeg" alt="" /><div className="hero-art-fade" /><span className="hero-art-mark">R</span></div>
            </section>

            <div className="content-grid">
              <section className="panel pairing-panel" aria-labelledby="pairing-heading">
                <div className="panel-heading">
                  <div className="panel-title"><span className="panel-index">01</span><div><h3 id="pairing-heading">ربط الجهاز</h3><p>امسح رمز الاستجابة السريعة باستخدام واتساب</p></div></div>
                  <span className="panel-mini-label">PAIR DEVICE</span>
                </div>
                <div className="pairing-body">
                  {connected ? (
                    <div className="connected-state" data-testid="state-connected">
                      <div className="connected-check"><Check size={31} /></div>
                      <strong>الجهاز متصل بنجاح</strong>
                      <span>{status.accountName || status.phoneNumberMasked || 'جلسة واتساب نشطة'}</span>
                      {status.lastConnectedAt && <small>آخر اتصال {new Date(status.lastConnectedAt).toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' })}</small>}
                    </div>
                  ) : (state === 'needs_qr' || status.qrAvailable) && qr ? (
                    <div className="qr-ready" data-testid="state-qr-pending">
                      <div className="qr-frame"><QRCodeSVG value={qr} size={190} level="M" marginSize={3} bgColor="#f4f5fa" fgColor="#141d39" aria-label="رمز ربط واتساب" /></div>
                      <div className="qr-instructions"><span className="qr-step">01</span><span>افتح واتساب على هاتفك</span><span className="qr-step">02</span><span>الإعدادات ← الأجهزة المرتبطة</span><span className="qr-step">03</span><span>امسح الرمز لإكمال الربط</span></div>
                      <small className="qr-note">الرمز مؤقت ويتجدد تلقائياً عند الحاجة</small>
                    </div>
                  ) : state === 'needs_qr' || status.qrAvailable ? (
                    <div className="qr-waiting" data-testid="state-qr-waiting"><div className="qr-placeholder"><span className="qr-corner corner-tl" /><span className="qr-corner corner-tr" /><span className="qr-corner corner-bl" /><span className="qr-corner corner-br" /><span className="qr-wait-dot" /></div><strong>في انتظار رمز الربط</strong><span>سيظهر رمز QR هنا حالما يصبح جاهزاً.</span></div>
                  ) : (
                    <div className="pairing-empty" data-testid="state-disconnected"><div className="phone-orbit"><Smartphone size={26} /><span /></div><strong>{state === 'connecting' || state === 'restarting' ? 'جارٍ تجهيز الاتصال' : 'لا يوجد جهاز مرتبط'}</strong><span>{state === 'connecting' || state === 'restarting' ? 'قد يستغرق ذلك لحظات قليلة.' : 'ابدأ الاتصال للحصول على رمز الربط.'}</span></div>
                  )}
                </div>
                {!connected && state !== 'needs_qr' && !status.qrAvailable && <button className="primary-button connect-button" disabled={busy || statusQuery.isFetching} onClick={() => run(connect)} data-testid="button-connect">{connect.isPending ? <><span className="button-loader" /> جارٍ بدء الاتصال</> : <><Wifi size={17} /> بدء الاتصال</>}</button>}
                {connected && <button className="secondary-button disconnect-button" disabled={busy} onClick={() => setConfirmDisconnect(true)} data-testid="button-disconnect"><WifiOff size={16} /> قطع الاتصال</button>}
              </section>

              <aside className="side-column">
                <section className="panel controls-panel">
                  <div className="panel-heading compact">
                    <div className="panel-title"><span className="panel-index">02</span><div><h3>إدارة الجلسة</h3><p>إجراءات الاتصال</p></div></div>
                    <CircleHelp size={16} className="muted-icon" />
                  </div>
                  <button className="control-row" onClick={() => setConfirmRestart(true)} disabled={busy} data-testid="button-restart"><span className="control-icon"><RotateCcw size={17} /></span><span className="control-copy"><strong>إعادة تشغيل الاتصال</strong><small>إعادة إنشاء الاتصال مع الاحتفاظ بالجلسة</small></span><ChevronLeft size={16} className="control-chevron" /></button>
                  <button className="control-row danger-row" onClick={() => setConfirmReset(true)} disabled={busy} data-testid="button-reset-session"><span className="control-icon"><AlertCircle size={17} /></span><span className="control-copy"><strong>إعادة ضبط الجلسة</strong><small>حذف الجلسة المحفوظة وطلب رمز جديد</small></span><ChevronLeft size={16} className="control-chevron" /></button>
                  {(restart.isPending || reset.isPending || disconnect.isPending) && <div className="action-progress"><span className="button-loader" /> جارٍ تنفيذ الإجراء...</div>}
                </section>

                <section className="panel events-panel">
                  <div className="panel-heading compact">
                    <div className="panel-title"><span className="panel-index">03</span><div><h3>سجل الأحداث</h3><p>آخر تنبيهات النظام</p></div></div>
                    <span className="event-count">{status.lastErrors?.length ?? 0}</span>
                  </div>
                  {status.lastErrors?.length ? (
                    <div className="event-list" data-testid="list-recent-errors">
                      {status.lastErrors.slice(0, 5).map((item, index) => (
                        <article className="event-item" key={`${item.at}-${index}`} data-testid={`event-error-${index}`}>
                          <span className="event-dot" /><div className="event-copy"><p>{item.message}</p><time dateTime={item.at}>{item.at ? new Date(item.at).toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' }) : 'وقت غير متاح'}</time></div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="events-empty" data-testid="state-no-errors"><span className="empty-star">✧</span><span>لا توجد أخطاء حديثة</span><small>كل شيء هادئ في غرفة التحكم.</small></div>
                  )}
                </section>
              </aside>
            </div>
          </>
        ) : null}

        <footer className="dashboard-footer"><span>𝑅𝐸𝑍𝐸 BOT <i>·</i> غرفة التحكم الخاصة</span><span><span className="footer-live-dot" /> تحديث مباشر للحالة</span></footer>
      </div>

      {(confirmReset || confirmRestart || confirmDisconnect) && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) { setConfirmReset(false); setConfirmRestart(false); setConfirmDisconnect(false); } }}>
          <section className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description" dir="rtl">
            <button className="modal-close" onClick={() => { setConfirmReset(false); setConfirmRestart(false); setConfirmDisconnect(false); }} aria-label="إغلاق" data-testid="button-close-confirm"><X size={18} /></button>
            <div className={`confirm-symbol ${confirmReset || confirmDisconnect ? 'danger-symbol' : ''}`}>{confirmReset ? <AlertCircle size={23} /> : confirmDisconnect ? <WifiOff size={23} /> : <RotateCcw size={23} />}</div>
            <span className="eyebrow">تأكيد الإجراء</span>
            <h2 id="confirm-title">{confirmReset ? 'إعادة ضبط الجلسة؟' : confirmDisconnect ? 'قطع اتصال واتساب؟' : 'إعادة تشغيل الاتصال؟'}</h2>
            <p id="confirm-description">{confirmReset ? 'سيتم حذف جلسة واتساب المحفوظة. ستحتاج إلى مسح رمز QR جديد لإعادة الربط.' : confirmDisconnect ? 'سيتم قطع الاتصال الحالي مع الاحتفاظ بالجلسة المحفوظة. يمكنك الاتصال مجدداً لاحقاً.' : 'سيتم إعادة إنشاء اتصال واتساب. ستبقى الجلسة المحفوظة كما هي.'}</p>
            <div className="dialog-actions">
              <button className="secondary-button" onClick={() => { setConfirmReset(false); setConfirmRestart(false); setConfirmDisconnect(false); }} data-testid="button-cancel-confirm">إلغاء</button>
              <button className={confirmReset || confirmDisconnect ? 'danger-button' : 'primary-button'} disabled={busy} onClick={() => {
                if (confirmReset) reset.mutate({ data: { confirm: true } }, { onSuccess: () => { setConfirmReset(false); setQr(null); refreshStatus(); } });
                else if (confirmDisconnect) run(disconnect, () => setConfirmDisconnect(false));
                else run(restart, () => setConfirmRestart(false));
              }} data-testid="button-confirm-action">{busy ? <><span className="button-loader" /> جارٍ التنفيذ</> : 'تأكيد ومتابعة'}</button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

function Home() {
  const qc = useQueryClient();
  const session = useGetDashboardSession({ query: { queryKey: getGetDashboardSessionQueryKey(), retry: false, refetchOnWindowFocus: true } });
  const login = useLoginDashboard();
  const logout = useLogoutDashboard({ request: { headers: session.data?.csrfToken ? { 'X-CSRF-Token': session.data.csrfToken } : {} } });
  const [loginError, setLoginError] = useState('');
  const [logoutError, setLogoutError] = useState('');
  if (session.isLoading) return <main className="auth-loading" aria-label="جارٍ التحقق من الجلسة" data-testid="loading-session"><div className="loading-mark"><Sparkles size={23} /></div><span className="skeleton skeleton-line" /><span className="skeleton skeleton-line short" /></main>;
  if (session.data?.authenticated) {
    return <Dashboard csrfToken={session.data.csrfToken} logoutPending={logout.isPending} logoutError={logoutError} onLogout={() => {
      setLogoutError('');
      logout.mutate(undefined, { onSuccess: () => { qc.setQueryData(getGetDashboardSessionQueryKey(), { authenticated: false, csrfToken: null }); qc.removeQueries({ queryKey: getGetBotStatusQueryKey() }); }, onError: (error) => setLogoutError(errorText(error)) });
    }} />;
  }
  return <LoginScreen pending={login.isPending} error={loginError} onLogin={(password) => {
    setLoginError('');
    login.mutate({ data: { password } }, { onSuccess: (result) => { qc.setQueryData(getGetDashboardSessionQueryKey(), result); qc.invalidateQueries({ queryKey: getGetDashboardSessionQueryKey() }); }, onError: (error) => setLoginError(errorText(error) || 'كلمة المرور غير صحيحة. حاول مرة أخرى.') });
  }} />;
}

function Router() {
  return <RoutedErrorBoundary><Switch><Route path="/" component={Home} /><Route component={NotFound} /></Switch></RoutedErrorBoundary>;
}

function RoutedErrorBoundary({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><Router /></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}

export default App;
