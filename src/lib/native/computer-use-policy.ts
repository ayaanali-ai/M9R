import { classifyWebActionRisk } from "./risk-core";

/** Only the bound control can indicate an effect. Task prose cannot grant consent. */
export function desktopEffect(target?:{role?:string;label?:string;value?:string}) {
  const label=target?.label?.trim();
  if(!label)return;
  const link=/^(hyperlink|link)$/i.test(target?.role??"");
  if(link && /^https:\/\/(?:www\.)?youtube\.com\/watch\?v=[\w-]+(?:[&#]|$)/i.test(target?.value??""))return;
  if(link && !/^(?:buy|pay|purchase|subscribe|checkout|order|send|post|publish|submit|delete|remove|erase|transfer|charge|refund)\b/i.test(label)
    && !/\b(?:checkout|payment|place order|transfer|confirm|proceed|buy now|pay now)\b/i.test(label))return;
  const risk=classifyWebActionRisk({action:"click",targetLabel:label}).category;
  return risk==="destroy" || risk==="outside" || risk==="money" ? risk : undefined;
}
