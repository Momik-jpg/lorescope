import { useState } from "react";
import { api, currentUser, setCurrentUser } from "./api";
import { href, useAsync, useRoute } from "./lib/router";
import { Home, RepoPage } from "./pages/Repo";

function Login({ proxyUser }: { proxyUser: string | null }) {
  const [user, setUser] = useState(currentUser());
  const [draft, setDraft] = useState("");
  if (proxyUser) return <span className="muted">Signed in as <b>{proxyUser}</b></span>;
  if (user) {
    return (
      <span className="login">
        <span className="muted">Signed in as <b>{user}</b></span>
        <button onClick={() => { setCurrentUser(null); setUser(null); location.reload(); }}>Sign out</button>
      </span>
    );
  }
  return (
    <form className="login" onSubmit={(e) => { e.preventDefault(); if (/^[\w.@-]{1,64}$/.test(draft)) { setCurrentUser(draft); setUser(draft); location.reload(); } }}>
      <input type="text" placeholder="Your name" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button type="submit">Sign in</button>
    </form>
  );
}

function SignInBanner() {
  const [draft, setDraft] = useState("");
  const [hidden, setHidden] = useState(false);
  if (hidden || currentUser()) return null;
  return (
    <form
      className="signin-banner"
      onSubmit={(e) => {
        e.preventDefault();
        if (/^[\w.@-]{1,64}$/.test(draft)) {
          setCurrentUser(draft);
          location.reload();
        }
      }}
    >
      <span>👋 Pick a name to comment, approve and open reviews.</span>
      <input type="text" placeholder="e.g. maya" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button className="primary" type="submit" disabled={!/^[\w.@-]{1,64}$/.test(draft)}>Continue</button>
      <span className="spacer" />
      <button type="button" onClick={() => setHidden(true)}>Just look around</button>
    </form>
  );
}

export function App() {
  const route = useRoute();
  const info = useAsync(() => api.info(), []);
  const [repo, ...rest] = route;
  if (info.data?.proxyAuth && info.data.user && currentUser() !== info.data.user) setCurrentUser(info.data.user);
  return (
    <>
      <header className="topbar">
        <a className="brand" href={href()}><img src="/favicon.svg" alt="" />Lorescope</a>
        {info.data?.backend === "demo" && <span className="badge demo" title="Serving the built-in sample repository">demo</span>}
        <span className="spacer" />
        <a href="https://github.com/Momik-jpg/lorescope" className="muted">GitHub</a>
        <Login proxyUser={info.data?.proxyAuth ? info.data.user : null} />
      </header>
      <main>
        {repo && info.data && !info.data.proxyAuth && <SignInBanner />}
        {repo ? <RepoPage key={repo} name={repo} rest={rest} /> : <Home />}
      </main>
    </>
  );
}
