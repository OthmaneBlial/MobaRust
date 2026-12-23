import { Plus, Trash2 } from "lucide-react";
import { MAX_SIGN_IN_STEPS, type SignInStep } from "./sign-in";

/** What a session answers by itself after the connection. */
export function SignInSteps({ steps, onChange }: { steps: SignInStep[]; onChange: (steps: SignInStep[] | undefined) => void }) {
  const change = (at: number, step: SignInStep) => onChange(steps.map((entry, index) => index === at ? step : entry));
  return <fieldset className="sign-in-steps">
    <legend>Sign-in steps</legend>
    <p>For questions a server asks after the connection. MobaRust waits for a text, then sends a line and Enter. It stops when a text does not appear within 30 seconds, or when you press Ctrl+C.</p>
    {steps.map((step, index) => {
      const secret = step.credential_ref !== undefined;
      return <div key={index} role="group" aria-label={`Step ${index + 1}`}>
        <label>Wait for<input required value={step.wait_for} placeholder="Password:" onChange={(event) => change(index, { ...step, wait_for: event.target.value })} /></label>
        <label>Then send<select value={secret ? "secret" : "text"} onChange={(event) => change(index, { wait_for: step.wait_for, ...(event.target.value === "secret" ? { credential_ref: "" } : { send: "" }) })}><option value="text">Text</option><option value="secret">Saved secret</option></select></label>
        {secret
          ? <label>Vault name<input required pattern="[A-Za-z0-9._\-]+" title="Letters, numbers, dots, dashes and underscores" value={step.credential_ref} placeholder="router-enable" onChange={(event) => change(index, { ...step, credential_ref: event.target.value })} /></label>
          : <label>Text<input value={step.send ?? ""} placeholder="Empty sends only Enter" onChange={(event) => change(index, { ...step, send: event.target.value })} /></label>}
        <button type="button" className="icon-button" title="Remove this step" aria-label={`Remove step ${index + 1}`} onClick={() => onChange(steps.length > 1 ? steps.filter((_, at) => at !== index) : undefined)}><Trash2 size={14} /></button>
      </div>;
    })}
    {steps.length < MAX_SIGN_IN_STEPS && <button type="button" className="outline-button" onClick={() => onChange([...steps, { wait_for: "", send: "" }])}><Plus size={14} /> Add step</button>}
    {steps.length > 0 && <p>Do not write a password as text: it would be saved in the session file. Save it in Tools → Credential vault and choose “Saved secret”.</p>}
  </fieldset>;
}
