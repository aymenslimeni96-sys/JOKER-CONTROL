import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./overrides.css";

const API = "/api";
const isArabic = (value = "") => /[\u0600-\u06ff]/.test(value);

function App() {
  const [user, setUser] = useState(null);
  const [language, setLanguage] = useState(localStorage.getItem("joker-language") === "ar" ? "ar" : "en");
  const [csrf, setCsrf] = useState("");
  const [guilds, setGuilds] = useState([]);
  const [guildId, setGuildId] = useState("");
  const [overview, setOverview] = useState(null);
  const [overviewGuildId, setOverviewGuildId] = useState("");
  const [resourcesGuildId, setResourcesGuildId] = useState("");
  const [membersGuildId, setMembersGuildId] = useState("");
  const [activityGuildId, setActivityGuildId] = useState("");
  const [tab, setTab] = useState("overview");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [members, setMembers] = useState([]);
  const [resources, setResources] = useState({ channels: [], roles: [] });
  const [activityData, setActivityData] = useState({ events: [], actions: [], hasMoreEvents: false, hasMoreActions: false });
  const [messages, setMessages] = useState([
    { role: "assistant", content: "JOKER AI is ready. Describe a server action in Arabic or English; sensitive changes are reviewed before they run." }
  ]);
  const [clarificationContext, setClarificationContext] = useState("");
  const [prompt, setPrompt] = useState("");
  const [pending, setPending] = useState(null);
  const [preview, setPreview] = useState(null);
  const [composer, setComposer] = useState({ type: "dm", memberId: "", channelId: "", message: "" });
  const [structure, setStructure] = useState({
    channelType: "text", channelName: "", selectedChannelId: "", renamedChannel: "",
    roleName: "", selectedRoleId: "", editedRoleName: "", selectedMemberId: "",
    allow: [], deny: [], permissionTargetId: ""
  });

  const selectedGuild = useMemo(() => guilds.find((guild) => guild.id === guildId), [guilds, guildId]);
  const currentOverview = overviewGuildId === guildId ? overview : null;
  const currentResources = resourcesGuildId === guildId ? resources : { channels: [], roles: [] };
  const currentMembers = membersGuildId === guildId ? members : [];
  const currentActivity = activityGuildId === guildId ? activityData : { events: [], actions: [], hasMoreEvents: false, hasMoreActions: false };

  async function request(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.method && options.method !== "GET" ? { "X-CSRF-Token": csrf } : {}),
        ...options.headers
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  }

  async function loadSession() {
    try {
      const session = await request("/auth/me");
      setUser(session.user);
      setCsrf(session.csrfToken);
      const available = await request("/guilds");
      setGuilds(available);
      const preferred = available.find((guild) => guild.botPresent);
      if (preferred) setGuildId((current) => current || preferred.id);
    } catch (err) {
      if (location.search.includes("auth=failed")) setError("Discord sign-in did not complete. Please try again.");
      else if (err.message !== "Please sign in with Discord.") setError(err.message);
    }
  }

  useEffect(() => { loadSession(); }, []);

  async function loadOverview() {
    if (!guildId) return;
    try {
      const [data, guildResources] = await Promise.all([
        request(`/guild/${guildId}/overview`), request(`/guild/${guildId}/resources`)
      ]);
      setOverview(data);
      setOverviewGuildId(guildId);
      setResources(guildResources);
      setResourcesGuildId(guildId);
    } catch (err) {
      setError(err.message);
    }
  }

  async function prepareAction(action) {
    const reviewed = await request("/actions/preview", {
      method: "POST", body: JSON.stringify({ guildId, action })
    });
    setPending({ action, confirmationId: reviewed.confirmationId });
    setPreview(reviewed);
  }

  useEffect(() => {
    loadOverview();
    const timer = setInterval(loadOverview, 12_000);
    return () => clearInterval(timer);
  }, [guildId]);

  async function loadActivity(append = false) {
    if (!guildId) return;
    const params = new URLSearchParams({ limit: "50" });
    if (append) {
      params.set("eventBefore", String(activityData.events.at(-1)?.id ?? Number.MAX_SAFE_INTEGER));
      params.set("actionBefore", String(activityData.actions.at(-1)?.id ?? Number.MAX_SAFE_INTEGER));
    }
    try {
      const page = await request(`/guild/${guildId}/activity?${params}`);
      setActivityData((current) => ({
        events: append ? [...current.events, ...page.events] : page.events,
        actions: append ? [...current.actions, ...page.actions] : page.actions,
        hasMoreEvents: page.hasMoreEvents,
        hasMoreActions: page.hasMoreActions
      }));
      setActivityGuildId(guildId);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    if (tab === "activity") loadActivity(false);
  }, [tab, guildId]);

  async function handleLogin() {
    location.href = `${API}/auth/login`;
  }

  async function handleLogout() {
    await request("/auth/logout", { method: "POST" });
    location.reload();
  }

  async function sendPrompt(event) {
    event.preventDefault();
    if (!prompt.trim() || !guildId || busy) return;
    const entered = prompt.trim();
    const input = clarificationContext ? `${clarificationContext}\nUser clarification: ${entered}` : entered;
    setPrompt("");
    setClarificationContext("");
    setError("");
    setMessages((items) => [...items, { role: "user", content: input }]);
    setBusy(true);
    try {
      const intent = await request("/assistant/interpret", {
        method: "POST", body: JSON.stringify({
          guildId, text: input,
          history: messages.slice(-8).map(({ role, content }) => ({ role, content }))
        })
      });
      if (intent.status !== "ready") {
        if (intent.status === "clarify") setClarificationContext(input);
        setMessages((items) => [...items, { role: "assistant", content: intent.question }]);
        return;
      }
      const reviewed = await request("/actions/preview", {
        method: "POST", body: JSON.stringify({ guildId, action: intent.action })
      });
      setPending({ action: intent.action, confirmationId: reviewed.confirmationId });
      setPreview(reviewed);
      setMessages((items) => [...items, { role: "assistant", content: reviewed.summary, pending: true }]);
    } catch (err) {
      setError(err.message);
      setMessages((items) => [...items, { role: "assistant", content: `Action not prepared: ${err.message}` }]);
    } finally {
      setBusy(false);
    }
  }

  async function confirmAction() {
    if (!pending) return;
    setBusy(true);
    setError("");
    try {
      const result = await request("/actions/execute", {
        method: "POST",
        body: JSON.stringify({ guildId, action: pending.action, confirmationId: pending.confirmationId })
      });
      setMessages((items) => [...items, {
        role: "assistant",
        content: `${result.summary}\nVerified by Discord: ${JSON.stringify(result.result)}`
      }]);
      setPending(null);
      setPreview(null);
      await loadOverview();
    } catch (err) {
      setError(err.message);
      setPending(null);
      setPreview(null);
      if (tab === "assistant") setMessages((items) => [...items, { role: "assistant", content: `Action failed: ${err.message}` }]);
    } finally {
      setBusy(false);
    }
  }

  async function toggleModule(module) {
    setError("");
    try {
      await prepareAction({
        type: "module_setting", moduleId: module.id, enabled: !module.enabled,
        threshold: module.threshold, mitigation: module.action
      });
    } catch (err) {
      setError(err.message);
    }
  }

  async function saveModule(module, settings) {
    setError("");
    try {
      await prepareAction({
        type: "module_setting", moduleId: module.id, enabled: settings.enabled,
        threshold: settings.threshold, mitigation: settings.action
      });
    } catch (err) {
      setError(err.message);
    }
  }

  async function searchMembers(event) {
    event.preventDefault();
    try {
      setMembers(await request(`/guild/${guildId}/members?q=${encodeURIComponent(query)}`));
      setMembersGuildId(guildId);
    } catch (err) {
      setError(err.message);
    }
  }

  async function sendComposer(event) {
    event.preventDefault();
    const action = composer.type === "dm"
      ? { type: "dm", memberId: composer.memberId, message: composer.message }
      : { type: "announcement", channelId: composer.channelId, message: composer.message };
    try {
      const reviewed = await request("/actions/preview", {
        method: "POST", body: JSON.stringify({ guildId, action })
      });
      setPending({ action, confirmationId: reviewed.confirmationId });
      setPreview(reviewed);
    } catch (err) {
      setError(err.message);
    }
  }

  if (!user) {
    return <main className="login-shell">
      <div className="login-card">
        <div className="brand-mark">J<span>•</span></div>
        <p className="eyebrow">SECURE SERVER OPERATIONS</p>
        <h1>JOKER <em>CONTROL</em></h1>
        <p className="muted">A command center for the servers you manage.</p>
        {error && <p className="error">{error}</p>}
        <button className="button button-gold wide" onClick={handleLogin}>Continue with Discord <span>↗</span></button>
        <p className="fineprint">Discord OAuth · No bot tokens in your browser</p>
      </div>
    </main>;
  }

  const modules = currentOverview?.modules ?? [];
  const operationalCount = modules.filter((module) => module.operational).length;
  const activeSection = language === "ar" ? ({
    overview: "نظرة عامة", security: "وحدات الحماية", assistant: "مركز أوامر جوكر AI",
    members: "إدارة الأعضاء", structure: "القنوات والرتب", messaging: "استوديو الرسائل", activity: "سجل الأمان والتدقيق"
  })[tab] : ({
    overview: "Command overview", security: "Security modules", assistant: "JOKER AI command center",
    members: "Member management", structure: "Channels & roles", messaging: "Message studio", activity: "Security & audit history"
  })[tab];

  return <div className="app-shell" dir={language === "ar" ? "rtl" : "ltr"} lang={language}>
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark small">J<span>•</span></div><div><b>JOKER</b><small>CONTROL</small></div></div>
      <div className="side-label">COMMAND</div>
      <nav>
        {[
          ["overview", "◈", language === "ar" ? "نظرة عامة" : "Overview"], ["assistant", "✳", language === "ar" ? "مركز أوامر AI" : "AI command center"],
          ["security", "⬡", language === "ar" ? "وحدات الحماية" : "Security modules"], ["members", "♙", language === "ar" ? "الأعضاء" : "Members"],
          ["structure", "▤", language === "ar" ? "القنوات والرتب" : "Channels & roles"],
          ["messaging", "✉", language === "ar" ? "الرسائل" : "Message studio"], ["activity", "≋", language === "ar" ? "سجل التدقيق" : "Audit history"]
        ].map(([key, icon, label]) => <button key={key} className={`nav-item ${tab === key ? "selected" : ""}`} onClick={() => setTab(key)}>
          <span>{icon}</span>{label}{key === "security" && <small>{operationalCount}/16</small>}
        </button>)}
      </nav>
      <div className="side-bottom"><div className={`connection ${overview ? "online" : ""}`}><i />{overview ? "Gateway connected" : "Connecting to server"}</div><span className="fineprint">JOKER CONTROL · SECURE SESSION</span></div>
    </aside>

    <main className="main">
      <header className="topbar">
        <div className="crumb"><span>JOKER CONTROL</span><b>/</b>{activeSection}</div>
        <div className="top-actions">
          <select aria-label="Select server" value={guildId} onChange={(event) => {
            setGuildId(event.target.value);
            setOverviewGuildId("");
            setResourcesGuildId("");
            setMembersGuildId("");
            setActivityGuildId("");
            setMembers([]);
            setActivityData({ events: [], actions: [], hasMoreEvents: false, hasMoreActions: false });
            setQuery("");
            setPending(null);
            setPreview(null);
            setClarificationContext("");
            setMessages([{ role: "assistant", content: "JOKER AI is ready. Describe a server action in Arabic or English; sensitive changes are reviewed before they run." }]);
            setComposer({ type: "dm", memberId: "", channelId: "", message: "" });
            setStructure((current) => ({
              ...current, selectedChannelId: "", selectedRoleId: "", selectedMemberId: "",
              permissionTargetId: "", allow: [], deny: []
            }));
          }}>
            <option value="">Select a server</option>
            {guilds.filter((guild) => guild.botPresent).map((guild) => <option value={guild.id} key={guild.id}>{guild.name}</option>)}
          </select>
          <button className="language-toggle" onClick={() => { const next = language === "ar" ? "en" : "ar"; setLanguage(next); localStorage.setItem("joker-language", next); }}>{language === "ar" ? "EN" : "عربي"}</button>
          <span className="user-chip">{user.username}</span>
          <button className="icon-button" title="Sign out" onClick={handleLogout}>↗</button>
        </div>
      </header>

      <div className="content">
        {error && <div className="error-banner"><span>{error}</span><button onClick={() => setError("")}>×</button></div>}
        {!selectedGuild ? <section className="empty-state"><div className="empty-icon">◇</div><h2>Choose a connected server</h2><p>Invite the bot to a server where you have Manage Server permission, then select it here.</p></section> :
          <>
            <div className="page-heading">
              <div><p className="eyebrow">{language === "ar" ? "إدارة الخادم" : "SERVER CONTROL"} / {selectedGuild.name.toUpperCase()}</p><h1>{activeSection}</h1><p className="muted">{language === "ar" ? "عمليات Discord مباشرة مع مراجعة قبل التغييرات الحساسة." : "Real-time Discord operations with review before sensitive changes."}</p></div>
              <div className="server-badge"><span className="pulse" /> LIVE GATEWAY</div>
            </div>

            {tab === "overview" && <Overview overview={currentOverview} onNavigate={setTab} />}
            {tab === "security" && <Security modules={modules} onToggle={toggleModule} onSave={saveModule} />}
            {tab === "assistant" && <Assistant messages={messages} prompt={prompt} setPrompt={setPrompt} sendPrompt={sendPrompt} busy={busy} onSuggestion={setPrompt} />}
            {tab === "members" && <section className="panel">
              <PanelTitle title="Member directory" subtitle="Search members by username or display name; choose a result to draft an action." />
              <form className="search-row" onSubmit={searchMembers}><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search at least 2 characters" /><button className="button button-gold">Search members</button></form>
              <div className="member-list">{currentMembers.map((member) => <button key={member.id} className="member-row" onClick={() => { setTab("assistant"); setPrompt(`Timeout <@${member.id}> for 10 minutes`); }}>
                <span className="avatar">{member.displayName.slice(0, 1).toUpperCase()}</span><span><b>{member.displayName}</b><small>@{member.username} · {member.id}</small></span><i>{member.bot ? "BOT" : "MEMBER"}</i>
              </button>)}</div>
            </section>}
            {tab === "structure" && <StructureManager structure={structure} setStructure={setStructure} resources={currentResources} members={currentMembers} onPrepare={async (action) => {
              try {
                await prepareAction(action);
              } catch (err) {
                setError(err.message);
              }
            }} />}
            {tab === "messaging" && <MessageStudio composer={composer} setComposer={setComposer} onSubmit={sendComposer} channels={currentResources.channels} members={currentMembers} />}
            {tab === "activity" && <Activity activity={currentActivity} loading={activityGuildId !== guildId} onLoadMore={() => loadActivity(true)} />}
          </>}
      </div>
    </main>
    {preview && <div className="modal-backdrop" role="presentation">
      <section className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <div className="modal-symbol">!</div><p className="eyebrow">REVIEW REQUIRED</p><h2 id="confirm-title">Confirm this action</h2>
        <p className="confirm-summary" dir={isArabic(preview.summary) ? "rtl" : "auto"}><b>{currentOverview?.guild.name ?? selectedGuild?.name}</b> · {preview.summary}</p>
        {preview.action?.message && <blockquote>{preview.action.message}</blockquote>}
        <p className="fineprint">Target and permissions were checked. The action is executed only after confirmation and verified against Discord.</p>
        <div className="modal-actions"><button className="button button-quiet" onClick={() => { setPending(null); setPreview(null); }}>Cancel</button><button className="button button-gold" disabled={busy} onClick={confirmAction}>{busy ? "Working…" : "Confirm & execute"}</button></div>
      </section>
    </div>}
  </div>;
}

function PanelTitle({ title, subtitle }) {
  return <div className="panel-title"><div><h2>{title}</h2><p>{subtitle}</p></div></div>;
}

function Overview({ overview, onNavigate }) {
  if (!overview) return <div className="loading">Connecting to Discord…</div>;
  const active = overview.modules.filter((module) => module.operational).length;
  return <>
    <div className="stats-grid">
      <Stat label="MEMBERS" value={overview.stats.members.toLocaleString()} icon="♙" />
      <Stat label="CHANNELS" value={overview.stats.channels} icon="▤" />
      <Stat label="ROLES" value={overview.stats.roles} icon="◉" />
      <Stat label="PROTECTIONS LIVE" value={`${active} / 16`} icon="⬡" accent />
    </div>
    <div className="overview-grid">
      <section className="panel protection-panel">
        <PanelTitle title="Protection status" subtitle="Operational status requires enabled settings, gateway events, intents, and bot permissions." />
        <div className="status-list">{overview.modules.slice(0, 8).map((module) => <div key={module.id} className="status-row"><span className={`status-dot ${module.operational ? "on" : ""}`} /><span>{module.name}</span><small>{module.operational ? "OPERATIONAL" : module.enabled ? "NEEDS SETUP" : "DISABLED"}</small></div>)}</div>
        <button className="text-button" onClick={() => onNavigate("security")}>Manage all 16 modules <span>→</span></button>
      </section>
      <section className="panel activity-panel">
        <PanelTitle title="Recent security activity" subtitle="Alerts from live Discord event monitoring." />
        <div className="compact-activity">{overview.events.slice(0, 5).map((event) => <div className="activity-row" key={event.id}><i className={`severity ${event.severity}`} /><div><b>{event.summary}</b><small>{event.module_id.replaceAll("_", " ")} · {new Date(event.created_at + "Z").toLocaleString()}</small></div></div>)}
          {overview.events.length === 0 && <p className="muted empty-copy">No detections recorded. Protection modules are disabled until configured.</p>}</div>
        <button className="text-button" onClick={() => onNavigate("activity")}>Open audit history <span>→</span></button>
      </section>
    </div>
    <section className="command-strip"><div><span className="sparkle">✳</span><span><b>JOKER AI</b><small>Natural language · reviewed actions · English & العربية</small></span></div><button className="button button-outline" onClick={() => onNavigate("assistant")}>Open command center →</button></section>
  </>;
}

function Stat({ label, value, icon, accent }) {
  return <div className={`stat-card ${accent ? "stat-accent" : ""}`}><div><span>{label}</span><strong>{value}</strong></div><i>{icon}</i></div>;
}

function Security({ modules, onToggle, onSave }) {
  return <div className="security-grid">{modules.map((module) => <ModuleCard key={module.id} module={module} onToggle={onToggle} onSave={onSave} />)}</div>;
}

function ModuleCard({ module, onToggle, onSave }) {
  const [threshold, setThreshold] = useState(module.threshold);
  const [action, setAction] = useState(module.action);
  useEffect(() => { setThreshold(module.threshold); setAction(module.action); }, [module.threshold, module.action]);
  const supportsMitigation = ["anti_spam", "anti_scam", "anti_phishing", "anti_invite", "anti_mention"].includes(module.id);
  const updateThreshold = (key, value) => setThreshold((current) => ({ ...current, [key]: Number(value) }));
  return <article className={`module-card ${module.operational ? "module-live" : ""}`}>
    <div className="module-top"><span className={`status-dot ${module.operational ? "on" : ""}`} /><span className="module-id">{module.id.replaceAll("_", " ")}</span>
      <button className={`switch ${module.enabled ? "switch-on" : ""}`} aria-label={`${module.enabled ? "Disable" : "Enable"} ${module.name}`} onClick={() => onToggle(module)}><i /></button>
    </div>
    <h3>{module.name}</h3><p>{module.description}</p>
    <div className="module-status">{module.operational ? "OPERATIONAL" : module.enabled ? "ENABLED · CHECK SETUP" : "DISABLED"}</div>
    {(module.missingIntents.length > 0 || module.missingPermissions.length > 0) && <div className="module-warning">
      {module.missingIntents.length > 0 && <span>Gateway intents: {module.missingIntents.join(", ")}</span>}
      {module.missingPermissions.length > 0 && <span>Bot permissions: {module.missingPermissions.join(", ")}</span>}
    </div>}
    <div className="module-foot"><span>Threshold: {module.threshold.count} / {module.threshold.windowSeconds}s</span><span>{module.action.replace("_", " ")}</span></div>
    <details className="module-settings"><summary>Configure module</summary>
      <div className="threshold-grid">
        <label>EVENT COUNT<input type="number" min="1" max="100" value={threshold.count} onChange={(event) => updateThreshold("count", event.target.value)} /></label>
        <label>WINDOW (SEC)<input type="number" min="1" max="3600" value={threshold.windowSeconds} onChange={(event) => updateThreshold("windowSeconds", event.target.value)} /></label>
        <label>MIN ACCOUNT AGE (DAYS)<input type="number" min="0" max="3650" value={threshold.minAccountAgeDays} onChange={(event) => updateThreshold("minAccountAgeDays", event.target.value)} /></label>
        <label>MAX MENTIONS<input type="number" min="1" max="100" value={threshold.maxMentions} onChange={(event) => updateThreshold("maxMentions", event.target.value)} /></label>
        <label className="threshold-wide">ALERT CHANNEL ID<input value={threshold.alertChannelId} onChange={(event) => setThreshold((current) => ({ ...current, alertChannelId: event.target.value }))} placeholder="Optional Discord channel ID" /></label>
        <label className="threshold-wide">MITIGATION<select value={action} disabled={!supportsMitigation} onChange={(event) => setAction(event.target.value)}>
          <option value="alert">Alert only</option><option value="delete_message">Delete triggering message</option><option value="timeout">10-minute timeout</option>
        </select></label>
        <button className="button button-outline threshold-save" onClick={() => onSave(module, { enabled: module.enabled, threshold, action })}>Save settings</button>
      </div>
    </details>
  </article>;
}

function Assistant({ messages, prompt, setPrompt, sendPrompt, busy, onSuggestion }) {
  return <section className="assistant-layout">
    <div className="panel chat-panel">
      <div className="chat-heading"><div className="ai-orb">✳</div><div><h2>JOKER AI</h2><p>Allowlisted Discord actions · Confirmation required</p></div><span className="online-label">ONLINE</span></div>
      <div className="chat-messages">{messages.map((message, index) => <div key={index} className={`chat-message ${message.role}`} dir={isArabic(message.content) ? "rtl" : "auto"}>
        <div className="message-label">{message.role === "assistant" ? "JOKER AI" : "YOU"}</div><p>{message.content}</p>
      </div>)}</div>
      <form className="chat-form" onSubmit={sendPrompt}><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} dir={isArabic(prompt) ? "rtl" : "auto"} placeholder="Ask JOKER to manage your server… / اكتب طلبك هنا" rows={2} maxLength={2000} />
        <div className="chat-bottom"><span>English & Arabic · No action runs without your confirmation</span><button className="button button-gold" disabled={busy || !prompt.trim()}>{busy ? "Thinking…" : "Prepare action"} <span>↑</span></button></div>
      </form>
    </div>
    <aside className="panel example-panel"><p className="eyebrow">TRY A COMMAND</p><h3>One clear instruction.</h3>
      {["Show server statistics", "Scan server security", "Close all text channels", "Enable anti-spam", "اقفل كل الرومات النصية"].map((item) => <button className="prompt-suggestion" key={item} onClick={() => onSuggestion(item)}><span>↳</span>{item}</button>)}
      <div className="safety-note"><span>◇</span><p>Actions use validated Discord IDs, permission and role-hierarchy checks, an explicit review step, and an audit record.</p></div>
    </aside>
  </section>;
}

function MessageStudio({ composer, setComposer, onSubmit, channels, members }) {
  return <section className="panel message-studio">
    <PanelTitle title="Private messages & announcements" subtitle="Preview the exact recipient, channel, and complete message before delivery." />
    <form className="studio-form" onSubmit={onSubmit}>
      <label>MESSAGE TYPE<select value={composer.type} onChange={(event) => setComposer({ ...composer, type: event.target.value })}><option value="dm">Private DM</option><option value="announcement">Channel announcement</option></select></label>
      {composer.type === "dm" ? <label>MEMBER<select required value={composer.memberId} onChange={(event) => setComposer({ ...composer, memberId: event.target.value })}>
        <option value="">Search for members first</option>{members.map((member) => <option value={member.id} key={member.id}>{member.displayName} · {member.id}</option>)}
      </select></label>
        : <label>CHANNEL<select required value={composer.channelId} onChange={(event) => setComposer({ ...composer, channelId: event.target.value })}>
          <option value="">Select a channel</option>{channels.filter((channel) => [0, 5].includes(channel.type)).map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}
        </select></label>}
      <label>MESSAGE<textarea required maxLength={2000} rows={6} value={composer.message} onChange={(event) => setComposer({ ...composer, message: event.target.value })} placeholder="Write the complete message…" /></label>
      <div className="studio-warning">Discord may reject DMs due to recipient privacy settings. Failed deliveries are reported; no retry or bulk send is performed.</div>
      <button className="button button-gold" disabled={!composer.message.trim()}>Review message before sending</button>
    </form>
  </section>;
}

function StructureManager({ structure, setStructure, resources, members, onPrepare }) {
  const update = (key, value) => setStructure((current) => ({ ...current, [key]: value }));
  const textChannels = resources.channels.filter((channel) => [0, 5].includes(channel.type));
  const permissions = ["ViewChannel", "SendMessages", "ReadMessageHistory", "ManageMessages", "EmbedLinks", "AttachFiles"];
  const togglePermission = (key, permission) => {
    const otherKey = key === "allow" ? "deny" : "allow";
    if (structure[key].includes(permission)) {
      update(key, structure[key].filter((item) => item !== permission));
    } else {
      setStructure((current) => ({
        ...current,
        [key]: [...current[key], permission],
        [otherKey]: current[otherKey].filter((item) => item !== permission)
      }));
    }
  };
  return <section className="structure-layout">
    <div className="panel">
      <PanelTitle title="Channel management" subtitle="Create, rename, delete, or change safe channel permissions. Each change is reviewed before execution." />
      <form className="studio-form" onSubmit={(event) => { event.preventDefault(); onPrepare({ type: "create_channel", channelName: structure.channelName, channelType: structure.channelType }); }}>
        <label>NEW CHANNEL<select value={structure.channelType} onChange={(event) => update("channelType", event.target.value)}><option value="text">Text</option><option value="voice">Voice</option><option value="category">Category</option></select></label>
        <label>CHANNEL NAME<input required maxLength={100} value={structure.channelName} onChange={(event) => update("channelName", event.target.value)} placeholder="announcements" /></label>
        <button className="button button-outline">Review channel creation</button>
      </form>
      <div className="structure-divider" />
      <div className="studio-form">
        <label>SELECT CHANNEL<select value={structure.selectedChannelId} onChange={(event) => update("selectedChannelId", event.target.value)}><option value="">Choose channel</option>{textChannels.map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}</select></label>
        <label>RENAME TO<input maxLength={100} value={structure.renamedChannel} onChange={(event) => update("renamedChannel", event.target.value)} placeholder="new-channel-name" /></label>
        <div className="structure-actions">
          <button className="button button-outline" disabled={!structure.selectedChannelId || !structure.renamedChannel.trim()} onClick={() => onPrepare({ type: "rename_channel", channelId: structure.selectedChannelId, channelName: structure.renamedChannel })}>Review rename</button>
          <button className="button button-danger" disabled={!structure.selectedChannelId} onClick={() => onPrepare({ type: "delete_channel", channelId: structure.selectedChannelId })}>Review delete</button>
        </div>
      </div>
      <div className="structure-divider" />
      <h3 className="subheading">Channel permissions</h3>
      <div className="studio-form">
        <label>ROLE<select value={structure.permissionTargetId} onChange={(event) => update("permissionTargetId", event.target.value)}><option value="">Choose role</option>{resources.roles.filter((role) => role.position > 0).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
        <div className="permission-columns">{[["allow", "ALLOW"], ["deny", "DENY"]].map(([key, title]) => <fieldset key={key}><legend>{title}</legend>{permissions.map((permission) => <label key={permission}><input type="checkbox" checked={structure[key].includes(permission)} onChange={() => togglePermission(key, permission)} />{permission}</label>)}</fieldset>)}</div>
        <button className="button button-outline" disabled={!structure.selectedChannelId || !structure.permissionTargetId || (!structure.allow.length && !structure.deny.length)} onClick={() => onPrepare({
          type: "channel_permissions", channelId: structure.selectedChannelId, targetId: structure.permissionTargetId,
          targetType: "role", allow: structure.allow, deny: structure.deny
        })}>Review permission update</button>
      </div>
    </div>
    <div className="panel">
      <PanelTitle title="Role management" subtitle="Create, rename, assign, and remove roles. Administrator permission is never assignable here." />
      <form className="studio-form" onSubmit={(event) => { event.preventDefault(); onPrepare({ type: "create_role", roleName: structure.roleName, permissions: [] }); }}>
        <label>NEW ROLE NAME<input required maxLength={100} value={structure.roleName} onChange={(event) => update("roleName", event.target.value)} placeholder="Community helper" /></label>
        <button className="button button-outline">Review role creation</button>
      </form>
      <div className="structure-divider" />
      <div className="studio-form">
        <label>SELECT ROLE<select value={structure.selectedRoleId} onChange={(event) => update("selectedRoleId", event.target.value)}><option value="">Choose role</option>{resources.roles.filter((role) => role.position > 0).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
        <label>RENAME TO<input maxLength={100} value={structure.editedRoleName} onChange={(event) => update("editedRoleName", event.target.value)} placeholder="New role name" /></label>
        <button className="button button-outline" disabled={!structure.selectedRoleId || !structure.editedRoleName.trim()} onClick={() => onPrepare({ type: "edit_role", roleId: structure.selectedRoleId, roleName: structure.editedRoleName })}>Review role edit</button>
      </div>
      <div className="structure-divider" />
      <div className="studio-form">
        <label>MEMBER<select value={structure.selectedMemberId} onChange={(event) => update("selectedMemberId", event.target.value)}><option value="">Search members first</option>{members.map((member) => <option value={member.id} key={member.id}>{member.displayName}</option>)}</select></label>
        <div className="structure-actions"><button className="button button-outline" disabled={!structure.selectedRoleId || !structure.selectedMemberId} onClick={() => onPrepare({ type: "assign_role", roleId: structure.selectedRoleId, memberId: structure.selectedMemberId })}>Assign role</button><button className="button button-quiet" disabled={!structure.selectedRoleId || !structure.selectedMemberId} onClick={() => onPrepare({ type: "remove_role", roleId: structure.selectedRoleId, memberId: structure.selectedMemberId })}>Remove role</button></div>
      </div>
    </div>
  </section>;
}

function Activity({ activity, loading, onLoadMore }) {
  const events = activity.events;
  const actions = activity.actions;
  return <section className="panel activity-page">
    <PanelTitle title="Security & audit history" subtitle="Dashboard actions and detections are stored in the local SQLite database." />
    {loading && <p className="muted">Loading activity…</p>}
    <h3 className="subheading">Security events</h3>
    <div className="audit-table">{events.map((event) => <div className="audit-row" key={`e-${event.id}`}><span className={`severity ${event.severity}`} /><b>{event.module_id.replaceAll("_", " ")}</b><span>{event.summary}</span><small>{new Date(event.created_at + "Z").toLocaleString()}</small></div>)}
      {!events.length && <p className="muted empty-copy">No security events have been recorded.</p>}</div>
    <h3 className="subheading">Dashboard actions</h3>
    <div className="audit-table">{actions.map((action) => <div className="audit-row" key={`a-${action.id}`}><span className={`outcome ${action.outcome}`}>●</span><b>{action.action.replaceAll("_", " ")}</b><span>{action.target}</span><small>{action.outcome} · {new Date(action.created_at + "Z").toLocaleString()}</small></div>)}
      {!actions.length && <p className="muted empty-copy">No dashboard actions yet.</p>}</div>
    {(activity.hasMoreEvents || activity.hasMoreActions) && <button className="button button-outline" onClick={onLoadMore}>Load older activity</button>}
  </section>;
}

createRoot(document.getElementById("root")).render(<App />);
