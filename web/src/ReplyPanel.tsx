import { useState, type FormEvent } from "react";
import type { Plan } from "../../src/core/types.js";
import type { Reply } from "../../src/server/api.js";
import { api, errorText } from "./api.js";

export function ReplyPanel({ jobId, plan }: { jobId: string; plan: Plan }) {
  const asking = plan.status === "needs_input";
  const questions = plan.questions.length ? plan.questions : ["補足を入力してください"];
  const [answers, setAnswers] = useState(() => questions.map(() => ""));
  const [revision, setRevision] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // 成功したら次の段階のイベントが届き、このパネルは消える
  async function send(reply: Reply) {
    setBusy(true);
    setError(undefined);
    try { await api.reply(jobId, reply); } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  const submit = (reply: Reply) => (e: FormEvent) => { e.preventDefault(); void send(reply); };

  return (
    <section className="notice waiting reply">
      <h2>{asking ? "Claudeからの質問" : "この方針で進めますか？"}</h2>
      <p className="pre">{plan.summary}</p>
      {plan.steps.length > 0 && <ol>{plan.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
      {asking ? (
        <form className="stack" onSubmit={submit({ type: "answer", answers })}>
          {questions.map((q, i) => (
            <label key={i} className="field">
              <span className="pre">{q}</span>
              <textarea required rows={2} value={answers[i]}
                onChange={(e) => setAnswers(answers.map((a, n) => (n === i ? e.target.value : a)))} />
            </label>
          ))}
          <div><button className="primary" disabled={busy || answers.some((a) => !a.trim())}>回答を送る</button></div>
        </form>
      ) : (
        <>
          <div><button type="button" className="primary" disabled={busy} onClick={() => send({ type: "approve" })}>承認して実装へ進む</button></div>
          <form className="stack" onSubmit={submit({ type: "revise", text: revision })}>
            <label className="field">
              <span>方針を直してほしい場合</span>
              <textarea required rows={2} value={revision} onChange={(e) => setRevision(e.target.value)} />
            </label>
            <div><button disabled={busy || !revision.trim()}>修正を依頼する</button></div>
          </form>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
