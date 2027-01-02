import { useEffect, useMemo, useState } from "react";
import { createLiveDmaReader } from "../lib/live-dma-reader";
import { createLiveDmaWriter } from "../lib/live-dma-writer";
import { initDeploymentProfile } from "../lib/deployment-profile";
import DeploymentProfileCanvas from "./DeploymentProfileCanvas";
import LiveRegistry from "./LiveRegistry";
import LiveWorkspace from "./LiveWorkspace";
import LiveRelease from "./LiveRelease";

const build = import.meta.env.VITE_BUILD_SHA || "local";
const releaseEnabled = import.meta.env.VITE_DMA_ENVIRONMENT === "dtf-test" &&
  import.meta.env.VITE_DMA_TEST_PORTAL_ORIGIN === window.location.origin &&
  window.location.protocol === "https:" && !window.location.hostname.endsWith(".github.io");

export function LiveDmaFrame({ children }) {
  return <div className="min-h-screen font-sans text-slate-800" data-dma-mode="live" data-build-sha={build}>{children}</div>;
}

function SignedIn({ apiOrigin, session, user, onLogout }) {
  const reader = useMemo(() => createLiveDmaReader({ apiOrigin, getAccessToken: session.getAccessToken }), [apiOrigin, session]);
  const writer = useMemo(() => createLiveDmaWriter({ apiOrigin, getAccessToken: session.getAccessToken, reader, canWrite: user.canWrite }), [apiOrigin, session, reader, user.canWrite]);
  return <LiveDmaWorkspace reader={reader} writer={writer} user={user} onLogout={onLogout} />;
}

export function LiveDmaWorkspace({ reader, writer, user, onLogout }) {
  const [query, setQuery] = useState("");
  const [section, setSection] = useState("bcc");
  const [selection, setSelection] = useState(null);
  const [generation, setGeneration] = useState(0);
  const [toast, setToast] = useState(null);
  const [profile, setProfile] = useState(initDeploymentProfile);
  const [profileOpen, setProfileOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { canWrite, name } = user;
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);
  const open = (next, readback) => {
    setGeneration((n) => n + 1);
    setSelection(next && { ref: next, readback });
    setBusy(false);
  };
  const back = (apiKind) => {
    if (apiKind) { setSection(apiKind); setQuery(""); }
    open(null);
  };
  return <>
    <header className="bg-slate-900 text-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-4">
        <span className="rounded-lg bg-amber-400 px-2 py-1 font-bold text-slate-900">D³</span>
        <div className="mr-auto"><p className="text-sm font-bold tracking-wide">DDD Discovery Canvas</p>
          <p className="text-xs text-slate-400">DigiTFactory · live · {build.slice(0, 8)}</p>
        </div>
        <button className="text-xs text-slate-200 hover:underline" disabled={busy} onClick={() => setProfileOpen(!profileOpen)}>
          {profileOpen ? "Вернуться к канвасам" : "6. Профиль развёртывания"}
        </button>
        <span className="text-xs text-slate-300">{name && `${name} · `}{canWrite ? "Автор" : "Только чтение"}</span>
        {onLogout && <button className="rounded-md border border-slate-600 px-3 py-1 text-sm hover:bg-slate-700" disabled={busy}
          onClick={() => { if (!selection || window.confirm("Выйти из DMA? Несохранённые изменения будут потеряны.")) onLogout(); }}>Выйти</button>}
      </div>
    </header>
    <main className="mx-auto max-w-7xl px-4 py-5">
      {profileOpen && <DeploymentProfileCanvas data={profile} setData={setProfile} />}
      <div hidden={profileOpen}>
        {releaseEnabled && selection?.ref.release ? <LiveRelease reader={reader} onBack={back} /> :
          selection ? <LiveWorkspace key={generation} selection={selection.ref} readback={selection.readback} reader={reader} writer={writer} canWrite={canWrite}
            onBack={back} onRefresh={open} onBusy={setBusy} showToast={setToast} /> :
            <LiveRegistry reader={reader} section={section} setSection={setSection} query={query} setQuery={setQuery} canWrite={canWrite}
              onOpen={({ id, designId, apiVersion, project, name }) => open({ kind: section, id, designId, apiVersion, project, name })}
              onRelease={releaseEnabled ? () => open({ release: true }) : undefined}
              onCreate={() => open({ create: true, kind: section })} onRefresh={() => open(null)} generation={generation} />}
      </div>
    </main>
    {toast && <div role="status" className="fixed bottom-6 right-6 z-50 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-lg">{toast}</div>}
  </>;
}

export default function LiveDma({ apiOrigin, session }) {
  const [auth, setAuth] = useState({ loading: true });
  useEffect(() => {
    let mounted = true;
    session.restore().then(
      (user) => { if (mounted) setAuth({ user }); },
      (error) => { if (mounted) setAuth({ error }); },
    );
    return () => { mounted = false; };
  }, [session]);
  useEffect(() => {
    // Anonymous read-only sessions have no token to refresh.
    if (!auth.user || auth.user.anonymous) return undefined;
    let mounted = true;
    const check = async () => {
      const token = await session.getAccessToken();
      if (mounted && !token) setAuth({ error: new Error("Срок действия сессии истёк. Войдите снова.") });
    };
    const timer = window.setInterval(check, 15_000);
    window.addEventListener("focus", check);
    return () => { mounted = false; window.clearInterval(timer); window.removeEventListener("focus", check); };
  }, [auth.user, session]);
  const authenticate = async (action) => {
    setAuth({ loading: true });
    try {
      await session[action]();
      if (action === "logout") setAuth({ user: null });
    } catch (error) { setAuth({ error }); }
  };
  return <LiveDmaFrame>
    {auth.user ? <SignedIn apiOrigin={apiOrigin} session={session} user={auth.user}
      onLogout={auth.user.anonymous ? undefined : () => authenticate("logout")} /> :
      <main className="mx-auto max-w-md px-4 pt-[15vh]">
        <section className="dma-card space-y-5 p-7">
          <div className="flex items-center gap-3"><span className="rounded-lg bg-amber-400 px-3 py-2 font-bold">D³</span>
            <h1 className="text-xl font-semibold">DDD Discovery Canvas</h1></div>
          {auth.loading ? <p role="status">Проверяем вход…</p> : <>
            <p className="text-sm text-slate-600">Войдите, чтобы открыть проекты и канвасы вашей команды.</p>
            {(auth.error || !apiOrigin) && <p className="dma-error" role="alert">{auth.error?.message || "Рабочий HTTPS-адрес DMA не настроен."}</p>}
            <button className="dma-primary w-full" onClick={() => authenticate("login")} disabled={!apiOrigin}>Войти</button>
          </>}
        </section>
        <p className="mt-3 text-center text-xs text-slate-500">DigiTFactory · {build.slice(0, 8)}</p>
      </main>}
  </LiveDmaFrame>;
}
