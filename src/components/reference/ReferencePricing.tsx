"use client";
import {useState} from "react";
import {useRouter} from "next/navigation";
import Link from "next/link";
import ReferencePage from "./ReferencePage";
import s from "./ReferenceHome.module.css";
import p from "./ReferencePricing.module.css";
const asset=(name:string)=>"/reference-innerwebs/"+name;
function PlanWindow({ title, kicker, status, children }: { title: string; kicker: string; status: string; children: React.ReactNode }) {
  return <article className={`${s.window} ${s.productWindow} ${p.plan}`}>
    <div className={s.titleBar}><span><img src={asset("b319737156808921.webp")} alt="" />{title}</span></div>
    <div className={`${s.productBody} ${p.planBody}`}><p className={s.productKicker}>{kicker}</p><h2 className={p.planName}>{title}</h2>{children}</div>
    <div className={s.statusBar}><span>{status}</span></div>
  </article>;
}

function Price({ amount, unit }: { amount: string; unit: string }) {
  return <p className={p.price}><span className={p.amount}>{amount}</span><span className={p.unit}>{unit}</span></p>;
}

export default function ReferencePricing(){
 const router=useRouter();const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  async function startCheckout() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/checkout", { method: "POST" });
      if (res.status === 401) {
        router.push(`/auth?mode=login&next=${encodeURIComponent("/pricing")}`);
        return;
      }
      const body = await res.json().catch(() => ({})) as { url?: string; error?: string };
      if (!res.ok || !body.url) { setError(body.error ?? "Could not start checkout. Try again."); setBusy(false); return; }
      window.location.assign(body.url);
    } catch {
      setError("Could not reach the billing service. Check your connection and try again.");
      setBusy(false);
    }
  }


 return <ReferencePage title="One desktop. One plan." intro="Bring the agents you already use."><div className={p.single}><PlanWindow title="M9R" kicker="Per computer" status="Founding plan"><Price amount="$17" unit="per month"/><p>Founding price for the first 500 subscribers. Connect your agents in a shared room on your computer. Your provider subscriptions are billed separately.</p><div className={s.productActions}><button className={s.productButton} disabled={busy} onClick={startCheckout}>{busy?"Opening checkout…":"Subscribe"}</button>{error&&<span role="alert">{error}</span>}<Link href="/#workbench">Try the demo →</Link></div></PlanWindow></div></ReferencePage>
}