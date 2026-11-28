import React from "react";
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { formatInvoiceMoney } from "./invoice-calculation.service.js";
import { builtInInvoiceTemplates, getBuiltInTemplate } from "./invoice-template.catalog.js";

type PdfInvoice = Record<string, any>;
type ColorSet = { primary: string; secondary: string; accent: string; background: string; text: string };

function colorsFor(invoice: PdfInvoice): ColorSet {
  const template = getBuiltInTemplate(invoice.templateId);
  const palette = template?.palette ?? builtInInvoiceTemplates[0]!.palette;
  const design = invoice.designConfiguration ?? {};
  return {
    primary: design.primaryColor ?? palette.primary,
    secondary: design.secondaryColor ?? palette.secondary,
    accent: design.accentColor ?? palette.accent,
    background: design.backgroundColor ?? palette.background,
    text: design.textColor ?? palette.text,
  };
}

function amount(invoice: PdfInvoice, value: number): string {
  try { return formatInvoiceMoney(value, invoice.currency); }
  catch { return `${invoice.currency} ${Number(value).toFixed(2)}`; }
}

function Rule({ color, width = 1 }: { color: string; width?: number }) {
  return <View style={{ borderBottomColor: color, borderBottomWidth: width, marginVertical: 8 }} />;
}

function isAllowedLogo(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try { const url = new URL(value); return url.protocol === "https:" && url.hostname === "res.cloudinary.com"; }
  catch { return false; }
}

function BusinessMark({ invoice, color, align = "left" }: { invoice: PdfInvoice; color: string; align?: "left" | "right" | "center" }) {
  const sender = invoice.senderSnapshot ?? {};
  const logo = sender.logo;
  return <View style={{ alignItems: align === "center" ? "center" : align === "right" ? "flex-end" : "flex-start", maxWidth: 250 }}>
    {isAllowedLogo(logo) && <Image src={logo} style={{ width: 92, height: 42, objectFit: "contain", marginBottom: 6 }} />}
    <Text style={{ color, fontSize: 12, fontWeight: 700 }}>{sender.name ?? "Business"}</Text>
    {sender.contactName ? <Text style={{ fontSize: 8, color: "#66716d", marginTop: 3 }}>{sender.contactName}</Text> : null}
    {[sender.email, sender.phone, sender.address, sender.website, sender.taxId ? `Tax ID: ${sender.taxId}` : ""].filter(Boolean).map((line: string, i: number) => <Text key={i} style={{ fontSize: 7.5, color: "#64706b", marginTop: 2, textAlign: align }}>{line}</Text>)}
  </View>;
}

function InvoiceHeading({ invoice, color, accent, centered = false }: { invoice: PdfInvoice; color: string; accent: string; centered?: boolean }) {
  return <View style={{ alignItems: centered ? "center" : "flex-end", minWidth: centered ? 0 : 150 }}>
    <Text style={{ color: accent, fontSize: 25, fontWeight: 700, letterSpacing: 1.2 }}>{invoice.title?.toUpperCase() || "INVOICE"}</Text>
    <Text style={{ color, fontSize: 9, marginTop: 5 }}>{invoice.invoiceNumber ?? "DRAFT"}</Text>
    <Text style={{ color: "#66716d", fontSize: 8, marginTop: 3 }}>{new Date(invoice.issueDate).toLocaleDateString("en-GB")}</Text>
  </View>;
}

function PartyBlock({ title, party, color, width = "48%" }: { title: string; party: Record<string, any>; color: string; width?: string }) {
  return <View style={{ width, padding: 10, backgroundColor: "#F7F8F7", borderRadius: 3 }}>
    <Text style={{ color, fontSize: 7, fontWeight: 700, letterSpacing: 0.8, marginBottom: 5 }}>{title}</Text>
    <Text style={{ color: "#27312d", fontSize: 9, fontWeight: 700 }}>{party.name ?? "—"}</Text>
    {party.contactName ? <Text style={{ color: "#5F6D66", fontSize: 7.5, marginTop: 3 }}>{party.contactName}</Text> : null}
    {[party.email, party.phone, party.address, party.taxId ? `Tax ID: ${party.taxId}` : ""].filter(Boolean).map((line: string, i: number) => <Text key={i} style={{ color: "#66716d", fontSize: 7, marginTop: 2 }}>{line}</Text>)}
  </View>;
}

function MetadataBlock({ invoice, color }: { invoice: PdfInvoice; color: string }) {
  const rows = [["Issue date", invoice.issueDate], ["Due date", invoice.dueDate], ["Payment terms", invoice.dueTerms], ["PO number", invoice.purchaseOrderNumber]];
  return <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 14, gap: 8 }}>
    {rows.filter(([, value]) => value).map(([label, value]) => <View key={String(label)} style={{ width: "23%", borderTopWidth: 1, borderTopColor: "#E6E9E7", paddingTop: 5 }}>
      <Text style={{ fontSize: 6.5, color: "#75807b", textTransform: "uppercase" }}>{label}</Text>
      <Text style={{ fontSize: 8, color, marginTop: 3 }}>{String(value).length > 22 ? new Date(value as string).toLocaleDateString("en-GB") : String(value)}</Text>
    </View>)}
  </View>;
}

function ItemTable({ invoice, colors, layout }: { invoice: PdfInvoice; colors: ColorSet; layout: string }) {
  const design = invoice.designConfiguration ?? {};
  const columns = [
    { title: "DESCRIPTION", width: "45%", align: "left" as const },
    { title: "QTY", width: "10%", align: "right" as const },
    { title: "UNIT PRICE", width: "20%", align: "right" as const },
    { title: "TOTAL", width: "25%", align: "right" as const },
  ];
  return <View style={{ marginTop: 18 }}>
    <View fixed style={{ flexDirection: "row", backgroundColor: layout === "market-day" ? colors.secondary : colors.primary, paddingVertical: 7, paddingHorizontal: 7, borderRadius: design.tableStyle === "boxed" ? 2 : 0 }}>
      {columns.map((column) => <Text key={column.title} style={{ width: column.width, color: layout === "market-day" ? colors.primary : "#FFFFFF", fontSize: 6.5, fontWeight: 700, textAlign: column.align }}>{column.title}</Text>)}
    </View>
    {(invoice.items ?? []).map((item: Record<string, any>, index: number) => <View key={index} wrap={false} style={{ flexDirection: "row", paddingHorizontal: 7, paddingVertical: 8, borderBottomColor: "#E6E9E7", borderBottomWidth: design.tableStyle === "minimal" ? 0.5 : 0.8, backgroundColor: design.tableStyle === "striped" && index % 2 ? colors.secondary : "#FFFFFF" }}>
      <View style={{ width: "45%" }}><Text style={{ fontSize: 8, color: colors.text, fontWeight: 700 }}>{item.name}</Text>{item.description ? <Text style={{ fontSize: 7, color: "#728078", marginTop: 3 }}>{item.description}</Text> : null}</View>
      <Text style={{ width: "10%", textAlign: "right", fontSize: 8, color: colors.text }}>{item.quantity} {item.unit}</Text>
      <Text style={{ width: "20%", textAlign: "right", fontSize: 8, color: colors.text }}>{amount(invoice, item.unitPrice)}</Text>
      <Text style={{ width: "25%", textAlign: "right", fontSize: 8, color: colors.text }}>{amount(invoice, item.lineTotal)}</Text>
    </View>)}
  </View>;
}

function Totals({ invoice, colors, layout }: { invoice: PdfInvoice; colors: ColorSet; layout: string }) {
  const rows: [string, number][] = [["Subtotal", invoice.subtotal]];
  if (invoice.itemDiscountTotal) rows.push(["Item discounts", -invoice.itemDiscountTotal]);
  if (invoice.invoiceDiscountTotal) rows.push(["Discount", -invoice.invoiceDiscountTotal]);
  if (invoice.taxTotal) rows.push(["Tax", invoice.taxTotal]);
  if (invoice.shippingTotal) rows.push(["Shipping", invoice.shippingTotal]);
  if (invoice.additionalChargesTotal) rows.push(["Additional charges", invoice.additionalChargesTotal]);
  rows.push(["Total", invoice.total]);
  rows.push(["Amount paid", invoice.amountPaid ?? 0]);
  rows.push(["Balance due", invoice.amountDue ?? invoice.total]);
  return <View style={{ marginTop: 16, marginLeft: "auto", width: layout === "signal" ? "50%" : "42%", padding: 10, backgroundColor: layout === "cashbook" ? colors.secondary : "#F8F9F8", borderTopWidth: 2, borderTopColor: colors.accent }}>
    {rows.map(([label, value]) => <View key={label} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: label === "Total" || label === "Balance due" ? 5 : 3, borderTopWidth: label === "Total" ? 0.8 : 0, borderTopColor: "#DCE1DD" }}>
      <Text style={{ fontSize: label === "Total" || label === "Balance due" ? 8.5 : 7.5, color: label === "Balance due" ? colors.primary : "#5D6B63", fontWeight: label === "Total" || label === "Balance due" ? 700 : 400 }}>{label}</Text>
      <Text style={{ fontSize: label === "Total" || label === "Balance due" ? 9 : 7.5, color: label === "Balance due" ? colors.primary : colors.text, fontWeight: label === "Total" || label === "Balance due" ? 700 : 400 }}>{amount(invoice, value)}</Text>
    </View>)}
  </View>;
}

function CashbackBalance({ invoice, colors }: { invoice: PdfInvoice; colors: ColorSet }) {
  const snapshot = invoice.cashbackSnapshot;
  if (!snapshot || !Number.isFinite(Number(snapshot.balance))) return null;
  const value = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: snapshot.currency || "NGN",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(snapshot.balance));
  return <View wrap={false} style={{ marginTop: 14, paddingVertical: 11, paddingHorizontal: 13, borderLeftWidth: 3, borderLeftColor: colors.accent, backgroundColor: colors.secondary, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
    <View style={{ flex: 1 }}>
      <Text style={{ color: colors.primary, fontSize: 7, fontWeight: 700, letterSpacing: 0.8 }}>YOUR CASHBACK BALANCE</Text>
      <Text style={{ color: colors.text, fontSize: 7, marginTop: 4 }}>Available with {invoice.senderSnapshot?.name || "this business"}. This reward balance is separate from the invoice total.</Text>
      {snapshot.asOf ? <Text style={{ color: "#68736E", fontSize: 6, marginTop: 3 }}>Balance as of {new Date(snapshot.asOf).toLocaleDateString("en-GB")}</Text> : null}
    </View>
    <Text style={{ color: colors.primary, fontSize: 12, fontWeight: 700 }}>{value}</Text>
  </View>;
}

function LayoutHeader({ invoice, layout, colors }: { invoice: PdfInvoice; layout: string; colors: ColorSet }) {
  const railLayouts = ["quiet-space", "offset-modern", "studio-grid", "advisory"];
  const centeredLayouts = ["atelier", "maison", "contact-sheet"];
  if (railLayouts.includes(layout)) return <View style={{ flexDirection: "row", minHeight: 100, marginBottom: 10 }}>
    <View style={{ width: 10, backgroundColor: colors.accent, marginRight: 18 }} />
    <View style={{ flex: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
      <BusinessMark invoice={invoice} color={colors.primary} />
      <InvoiceHeading invoice={invoice} color={colors.primary} accent={colors.accent} />
    </View>
  </View>;
  if (centeredLayouts.includes(layout)) return <View style={{ alignItems: "center", paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.accent, marginBottom: 12 }}>
    <BusinessMark invoice={invoice} color={colors.primary} align="center" />
    <View style={{ marginTop: 10 }}><InvoiceHeading invoice={invoice} color={colors.primary} accent={colors.accent} centered /></View>
  </View>;
  if (["northstar", "nocturne", "color-study", "signal"].includes(layout)) return <View style={{ backgroundColor: colors.primary, padding: layout === "signal" ? 20 : 15, borderRadius: layout === "nocturne" ? 0 : 4, marginBottom: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
    <View style={{ flex: 1 }}><BusinessMark invoice={invoice} color="#FFFFFF" /></View>
    <InvoiceHeading invoice={invoice} color="#FFFFFF" accent={colors.accent} />
  </View>;
  if (["facet", "circuit", "horizon"].includes(layout)) return <View style={{ borderTopWidth: layout === "horizon" ? 8 : 2, borderTopColor: colors.accent, borderLeftWidth: layout === "facet" ? 8 : 0, borderLeftColor: colors.primary, padding: 12, marginBottom: 12, flexDirection: "row", justifyContent: "space-between", backgroundColor: layout === "circuit" ? colors.secondary : "#FFFFFF" }}>
    <BusinessMark invoice={invoice} color={colors.primary} />
    <InvoiceHeading invoice={invoice} color={colors.primary} accent={colors.accent} />
  </View>;
  if (["meridian", "cashbook", "market-day", "site-ledger"].includes(layout)) return <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", borderBottomWidth: 2, borderBottomColor: colors.primary, paddingBottom: 10, marginBottom: 8 }}>
    <InvoiceHeading invoice={invoice} color={colors.primary} accent={colors.accent} />
    <BusinessMark invoice={invoice} color={colors.primary} align="right" />
  </View>;
  if (["independent", "service-record", "longform"].includes(layout)) return <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 12, minHeight: 100 }}>
    <View style={{ width: "56%" }}><InvoiceHeading invoice={invoice} color={colors.primary} accent={colors.accent} /></View>
    <BusinessMark invoice={invoice} color={colors.primary} align="right" />
  </View>;
  return <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.secondary, marginBottom: 8 }}>
    <BusinessMark invoice={invoice} color={colors.primary} />
    <InvoiceHeading invoice={invoice} color={colors.primary} accent={colors.accent} />
  </View>;
}

function PaymentBox({ invoice, colors }: { invoice: PdfInvoice; colors: ColorSet }) {
  const payment = invoice.paymentInstructions ?? {};
  const lines = [payment.instructions, payment.bankName && `Bank: ${payment.bankName}`, payment.accountName && `Account name: ${payment.accountName}`, payment.accountNumber && `Account number: ${payment.accountNumber}`, payment.reference && `Reference: ${payment.reference}`, payment.paymentLink].filter(Boolean);
  if (!lines.length) return null;
  return <View style={{ marginTop: 16, padding: 10, backgroundColor: colors.secondary, borderLeftWidth: 3, borderLeftColor: colors.accent }}>
    <Text style={{ fontSize: 7.5, color: colors.primary, fontWeight: 700, marginBottom: 5 }}>PAYMENT INFORMATION</Text>
    {lines.map((line: string, index: number) => <Text key={index} style={{ fontSize: 7.2, color: colors.text, marginTop: 2 }}>{line}</Text>)}
  </View>;
}

function InvoiceDocumentContent({ invoice }: { invoice: PdfInvoice }) {
  const colors = colorsFor(invoice);
  const layout = getBuiltInTemplate(invoice.templateId)?.layout ?? "signature";
  const design = invoice.designConfiguration ?? {};
  const pageStyles = StyleSheet.create({
    page: { backgroundColor: colors.background, paddingTop: 42, paddingBottom: 48, paddingHorizontal: 42, color: colors.text, fontFamily: design.fontFamily ?? "Helvetica", fontSize: 9 },
    content: { flexGrow: 1 },
    footer: { position: "absolute", bottom: 18, left: 42, right: 42, borderTopWidth: 0.7, borderTopColor: colors.secondary, paddingTop: 6, flexDirection: "row", justifyContent: "space-between" },
  });
  const statusLabel = invoice.paymentStatus === "paid" && invoice.amountDue <= 0 ? "PAID" : invoice.amountPaid > 0 ? "PARTIALLY PAID" : "UNPAID";
  const statusColor = invoice.paymentStatus === "paid" && invoice.amountDue <= 0 ? "#16834A" : invoice.amountPaid > 0 ? "#A76510" : "#69736E";
  return <Page size="A4" style={pageStyles.page} wrap>
    {layout === "site-ledger" && <View style={{ height: 6, backgroundColor: colors.accent, marginTop: -42, marginHorizontal: -42, marginBottom: 20 }} />}
    <View style={pageStyles.content}>
      {layout === "signature" && <View style={{ borderTopWidth: 8, borderTopColor: colors.accent, marginTop: -42, marginHorizontal: -42, paddingTop: 28, paddingHorizontal: 42, marginBottom: 14 }} />}
      {layout === "signal" && <View style={{ position: "absolute", top: 6, right: 0, textAlign: "right" }}><Text style={{ color: colors.accent, fontSize: 7, letterSpacing: 2 }}>PAYMENT DOCUMENT</Text></View>}
      <LayoutHeader invoice={invoice} layout={layout} colors={colors} />
      <View style={{ alignSelf: "flex-end", marginTop: -6, marginBottom: 4, borderRadius: 12, borderWidth: 0.8, borderColor: statusColor, paddingVertical: 3, paddingHorizontal: 8 }}><Text style={{ color: statusColor, fontSize: 7, fontWeight: 700, letterSpacing: 0.6 }}>{statusLabel}</Text></View>
      {layout === "meridian" && <View style={{ padding: 9, backgroundColor: colors.secondary, marginBottom: 9, flexDirection: "row", justifyContent: "space-between" }}><Text style={{ color: colors.primary, fontSize: 7 }}>ACCOUNT STATEMENT</Text><Text style={{ color: colors.primary, fontSize: 7 }}>DUE {new Date(invoice.dueDate).toLocaleDateString("en-GB")}</Text></View>}
      {layout === "site-ledger" && <View style={{ flexDirection: "row", gap: 8, marginBottom: 10 }}><Text style={{ color: colors.primary, fontSize: 8 }}>SITE / PROJECT</Text><Text style={{ color: colors.text, fontSize: 8 }}>{invoice.title}</Text><Text style={{ color: colors.primary, fontSize: 8 }}>PO</Text><Text style={{ color: colors.text, fontSize: 8 }}>{invoice.purchaseOrderNumber || "—"}</Text></View>}
      {layout === "signal" && <View style={{ marginBottom: 10 }}><Text style={{ fontSize: 8, color: colors.primary, fontWeight: 700 }}>AMOUNT DUE</Text><Text style={{ fontSize: 20, color: colors.accent, marginTop: 3 }}>{amount(invoice, invoice.amountDue ?? invoice.total)}</Text></View>}
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10, marginTop: layout === "market-day" ? 5 : 10 }}>
        <PartyBlock title="BILL TO" party={invoice.customerSnapshot ?? {}} color={colors.primary} width={layout === "longform" ? "56%" : "48%"} />
        <PartyBlock title="BILL FROM" party={invoice.senderSnapshot ?? {}} color={colors.primary} width={layout === "longform" ? "38%" : "48%"} />
      </View>
      <MetadataBlock invoice={invoice} color={colors.primary} />
      {layout === "advisory" && <Rule color={colors.accent} width={2} />}
      <ItemTable invoice={invoice} colors={colors} layout={layout} />
      <Totals invoice={invoice} colors={colors} layout={layout} />
      <CashbackBalance invoice={invoice} colors={colors} />
      <PaymentBox invoice={invoice} colors={colors} />
      {invoice.notes ? <View style={{ marginTop: 14 }}><Text style={{ color: colors.primary, fontWeight: 700, fontSize: 7.5, marginBottom: 4 }}>NOTES</Text><Text style={{ fontSize: 7.5, color: colors.text, lineHeight: 1.4 }}>{invoice.notes}</Text></View> : null}
      {invoice.terms ? <View style={{ marginTop: 9 }}><Text style={{ color: colors.primary, fontWeight: 700, fontSize: 7.5, marginBottom: 4 }}>TERMS & CONDITIONS</Text><Text style={{ fontSize: 7, color: "#68736E", lineHeight: 1.35 }}>{invoice.terms}</Text></View> : null}
      {Array.isArray(invoice.attachments) && invoice.attachments.length > 0 ? <View style={{ marginTop: 14 }} wrap>
        <Text style={{ color: colors.primary, fontWeight: 700, fontSize: 7.5, marginBottom: 7 }}>ATTACHMENTS</Text>
        {invoice.attachments.map((attachment: Record<string, any>, index: number) => { let safeUrl = false; try { const url = new URL(attachment.url); safeUrl = url.protocol === "https:" && url.hostname === "res.cloudinary.com"; } catch { /* Ignore invalid stored assets. */ } return safeUrl ? <View key={attachment.id ?? index} wrap={false} style={{ marginBottom: 9 }}>
          <Image src={attachment.url} style={{ width: attachment.displaySize === "small" ? 150 : attachment.displaySize === "large" ? 440 : 280, maxHeight: 300, objectFit: "contain" }} />
          {attachment.caption ? <Text style={{ marginTop: 3, color: "#68736E", fontSize: 6.5 }}>{attachment.caption}</Text> : null}
        </View> : null; })}
      </View> : null}
      {invoice.signatureData && /^data:image\/(png|jpeg);base64,/.test(invoice.signatureData) ? <View style={{ marginTop: 16, width: 160 }}><Image src={invoice.signatureData} style={{ width: 130, height: 48, objectFit: "contain" }} /><Rule color="#B8C0BB" /><Text style={{ fontSize: 6.5, color: "#6B756F" }}>AUTHORIZED SIGNATURE</Text></View> : null}
      {invoice.footerText ? <Text style={{ marginTop: 14, fontSize: 7, color: "#68736E", textAlign: "center" }}>{invoice.footerText}</Text> : null}
      {statusLabel !== "UNPAID" && design.showPaidStamp !== false ? <View style={{ position: "absolute", top: 92, right: 5, transform: "rotate(-12deg)", borderWidth: 2, borderColor: design.stampColor ?? colors.accent, paddingHorizontal: 11, paddingVertical: 5, opacity: 0.72 }}><Text style={{ color: design.stampColor ?? colors.accent, fontSize: 14, fontWeight: 700, letterSpacing: 2 }}>{statusLabel}</Text>{invoice.paidAt ? <Text style={{ color: design.stampColor ?? colors.accent, fontSize: 6, textAlign: "center", marginTop: 2 }}>Paid: {new Date(invoice.paidAt).toLocaleDateString("en-GB")}</Text> : null}</View> : null}
    </View>
    <View fixed style={pageStyles.footer}>
      <Text style={{ fontSize: 6.5, color: "#7B857F" }}>{invoice.footerText || invoice.senderSnapshot?.name || ""}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} style={{ fontSize: 6.5, color: "#7B857F" }} />
    </View>
    {invoice.earnStackWatermark === true ? <Text fixed style={{ position: "absolute", bottom: 4, left: 42, right: 42, textAlign: "center", fontSize: 6.5, color: "#9AA19D", letterSpacing: 1.1 }}>EARNSTACK</Text> : null}
  </Page>;
}

export function InvoicePdfDocument({ invoice }: { invoice: PdfInvoice }) {
  return <Document title={`${invoice.invoiceNumber || "Draft invoice"} — ${invoice.senderSnapshot?.name ?? "EarnStack"}`} author="EarnStack" subject="Invoice">
    <InvoiceDocumentContent invoice={invoice} />
  </Document>;
}

export async function renderInvoicePdf(invoice: PdfInvoice): Promise<Buffer> {
  return await renderToBuffer(<InvoicePdfDocument invoice={invoice} />);
}
