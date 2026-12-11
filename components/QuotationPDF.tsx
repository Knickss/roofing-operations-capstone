"use client";

import { Document, Page, Text, View, Image, StyleSheet } from "@react-pdf/renderer";
import type { Quotation } from "@/lib/quotation-types";
import {
  buildQuotationDocumentItems,
  formatQuotationDocumentDate,
  formatQuotationNumber,
  formatQuotationPaymentTerms,
  type QuotationDocumentItem,
} from "@/lib/quotations/document";
import { businessContactLines, resolveBusinessDocument } from "@/lib/business-settings/types";
import { formatDateTime } from "@/lib/formatters";

const styles = StyleSheet.create({
  page: { padding: 40, paddingTop: 70, paddingBottom: 60, backgroundColor: "#FFFFFF", fontFamily: "Helvetica" },
  runningHeader: { position: "absolute", top: 24, left: 40, right: 40 },
  pageNumber: { position: "absolute", bottom: 24, left: 40, right: 40, textAlign: "right", fontSize: 8, color: "#6B7280" },
  header: {
    marginBottom: 18,
    borderBottom: 2,
    borderBottomColor: "#000000",
    paddingBottom: 12,
  },
  title: { fontSize: 22, fontWeight: "bold", textTransform: "uppercase" },
  businessName: { fontSize: 12, color: "#111827", marginTop: 6 },
  tagline: { fontSize: 9, color: "#4B5563", marginTop: 2 },
  contact: { fontSize: 9, color: "#4B5563", marginTop: 2 },
  meta: { marginTop: 16, marginBottom: 4 },
  metaRow: { flexDirection: "row", justifyContent: "space-between" },
  metaBlock: { width: "48%" },
  metaBlockRight: { width: "48%", alignItems: "flex-end" },
  label: {
    fontSize: 9,
    color: "#6B7280",
    textTransform: "uppercase",
    fontWeight: "bold",
  },
  value: { fontSize: 12, marginTop: 3, fontWeight: "bold" },
  table: { marginTop: 18 },
  sectionDivider: {
    marginTop: 12,
    marginBottom: 6,
    fontSize: 9,
    textTransform: "uppercase",
    color: "#6B7280",
    fontWeight: "bold",
  },
  tableHeader: {
    flexDirection: "row",
    borderBottom: 1,
    borderBottomColor: "#E5E7EB",
    paddingBottom: 5,
    marginBottom: 8,
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 8,
    borderBottom: 1,
    borderBottomColor: "#F3F4F6",
  },
  detail: { fontSize: 8, color: "#4B5563", lineHeight: 1.4, marginTop: 3 },
  batch: { paddingVertical: 4, paddingLeft: 8 },
  colName: { width: "42%", paddingRight: 8, fontSize: 10 },
  colQty: { width: "25%", paddingRight: 8, fontSize: 10, textAlign: "right" },
  colPrice: { width: "18%", paddingRight: 8, fontSize: 10, textAlign: "right" },
  colTotal: { width: "15%", fontSize: 10, textAlign: "right", fontWeight: "bold" },
  footer: {
    marginTop: 24,
    borderTop: 2,
    borderTopColor: "#000000",
    paddingTop: 10,
    alignItems: "flex-end",
  },
  grandTotalLabel: { fontSize: 9, textTransform: "uppercase", color: "#6B7280" },
  grandTotalValue: { fontSize: 22, fontWeight: "bold", marginTop: 2 },
  terms: { marginTop: 28 },
  termsTitle: {
    fontSize: 9,
    textTransform: "uppercase",
    color: "#6B7280",
    fontWeight: "bold",
    marginBottom: 8,
  },
  termRow: { flexDirection: "row", marginBottom: 6 },
  termIndex: { width: 14, fontSize: 8, color: "#4B5563" },
  termText: { flex: 1, fontSize: 8, color: "#4B5563", lineHeight: 1.4 },
  signOff: { marginTop: 24 },
  acceptanceStatement: { fontSize: 8, color: "#4B5563", lineHeight: 1.4, marginBottom: 18 },
  signatureRow: { flexDirection: "row", justifyContent: "space-between" },
  signatureBlock: { width: "46%" },
  signOffTitle: {
    fontSize: 10,
    fontWeight: "bold",
    textTransform: "uppercase",
    color: "#111827",
  },
  signatureLine: {
    height: 60,
    borderBottomWidth: 1,
    borderBottomColor: "#111827",
  },
  signCaption: {
    fontSize: 9,
    color: "#4B5563",
    marginTop: 6,
  },
});

export function QuotationPDF({ quotation }: { quotation: Quotation }) {
  const issuedOn = formatQuotationDocumentDate(quotation.createdAt);
  const quotationNumber = formatQuotationNumber(quotation);
  const document = resolveBusinessDocument(quotation.documentSnapshot);
  const contactLines = businessContactLines(document);
  const { calculatedItems, addOnItems } = buildQuotationDocumentItems(quotation);
  const paymentTerms = formatQuotationPaymentTerms(quotation);

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.runningHeader} fixed>
          <Text style={{ fontSize: 8, color: "#6B7280", marginBottom: 7 }}>{quotationNumber} | Price quotation</Text>
        </View>
        <Text style={styles.pageNumber} fixed render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        <View style={styles.header}>
          {document.logoDataUrl ? <Image src={document.logoDataUrl} style={{ width: 100, height: 48, objectFit: "contain", objectPosition: "left", marginBottom: 10 }} /> : null}
          <Text style={styles.title}>Price Quotation</Text>
          <Text style={styles.businessName}>{document.legalName}</Text>
          {document.tagline ? <Text style={styles.tagline}>{document.tagline}</Text> : null}
          {contactLines.map((line, index) => (
            <Text key={index} style={styles.contact}>
              {line}
            </Text>
          ))}
        </View>

        <View style={styles.meta}>
          <View style={styles.metaRow}>
            <View style={styles.metaBlock}>
              <Text style={styles.label}>Prepared For</Text>
              <Text style={styles.value}>{quotation.clientName}</Text>
              {quotation.clientPhone ? <Text style={styles.contact}>Mobile: {quotation.clientPhone}</Text> : null}
            </View>
            <View style={styles.metaBlockRight}>
              <Text style={styles.label}>Quotation No.</Text>
              <Text style={styles.value}>{quotationNumber}</Text>
            </View>
          </View>
          <View style={[styles.metaRow, { marginTop: 12 }]}>
            <View style={styles.metaBlock}>
              <Text style={styles.label}>Date Issued</Text>
              <Text style={styles.value}>{issuedOn}</Text>
            </View>
            {quotation.validUntil ? <View style={styles.metaBlockRight}><Text style={styles.label}>Valid until</Text><Text style={styles.value}>{formatDateTime(quotation.validUntil)}</Text></View> : null}
          </View>
        </View>

        {paymentTerms ? <View style={{ marginTop: 10 }}><Text style={styles.contact}>{paymentTerms}</Text></View> : null}
        <View style={styles.table}>
          <PdfTableHeader />
          {calculatedItems.map((item) => (
            <PdfItemRow key={item.id} item={item} />
          ))}
          {addOnItems.length > 0 ? (
            <>
              <Text style={styles.sectionDivider} minPresenceAhead={48}>Manual add-ons</Text>
              {addOnItems.map((item) => (
                <PdfItemRow key={item.id} item={item} />
              ))}
            </>
          ) : null}
        </View>

        <View style={styles.footer} wrap={false}>
          <Text style={styles.grandTotalLabel}>Grand Total Amount</Text>
          <Text style={styles.grandTotalValue}>
            PHP{" "}
            {Number(quotation.totalAmount).toLocaleString("en-PH", {
              minimumFractionDigits: 2,
            })}
          </Text>
        </View>

        <View>
          {document.quotationTerms.length ?
          <View style={styles.terms} wrap={document.quotationTerms.join("").length > 1500} minPresenceAhead={document.paymentInstructions ? 0 : 160}>
            <Text style={styles.termsTitle} fixed minPresenceAhead={24}>Terms and conditions</Text>
            {document.quotationTerms.map((term, index) => (
              <View key={index} style={styles.termRow} wrap={false}>
                <Text style={styles.termIndex}>{index + 1}.</Text>
                <Text style={styles.termText}>{term}</Text>
              </View>
            ))}
          </View> : null}
          {document.paymentInstructions ? <View style={styles.terms} minPresenceAhead={130}>
            <Text style={styles.termsTitle} minPresenceAhead={24}>Payment instructions</Text>
            <Text style={styles.termText}>{document.paymentInstructions}</Text>
          </View> : null}

          <View style={styles.signOff} wrap={false}>
            <Text style={styles.acceptanceStatement}>As the customer or authorized representative, I accept the products, quantities, prices, and terms in this quotation. Acceptance is separate from payment confirmation.</Text>
            <View style={styles.signatureRow}>
              <View style={styles.signatureBlock}>
                <Text style={styles.signOffTitle}>Prepared by</Text>
                <View style={styles.signatureLine} />
                <Text style={styles.signCaption}>Name / Signature / Date</Text>
              </View>
              <View style={styles.signatureBlock}>
                <Text style={styles.signOffTitle}>Accepted by customer</Text>
                <View style={styles.signatureLine} />
                <Text style={styles.signCaption}>Name / Signature / Date</Text>
              </View>
            </View>
          </View>
        </View>
      </Page>
    </Document>
  );
}

function PdfTableHeader() {
  return <View style={styles.tableHeader} fixed>
    <Text style={[styles.colName, styles.label]}>Material Description</Text>
    <Text style={[styles.colQty, styles.label]}>Qty/Unit</Text>
    <Text style={[styles.colPrice, styles.label]}>Unit Price</Text>
    <Text style={[styles.colTotal, styles.label]}>Subtotal (PHP)</Text>
  </View>;
}

function PdfItemRow({ item }: { item: QuotationDocumentItem }) {
  return (
    <View>
    <View style={styles.tableRow} wrap={false} minPresenceAhead={item.batches.length || item.mouldingLabels.length ? 36 : 0}>
      <View style={styles.colName}>
        <Text>{item.materialName}</Text>
        {item.sku ? <Text style={styles.contact}>SKU: {item.sku}</Text> : null}
        {item.selectedColor ? (
          <Text style={{ marginTop: 2, fontSize: 8, color: "#6B7280" }}>
            Color: {item.selectedColor}
          </Text>
        ) : null}
        <Text style={styles.detail}>{item.sourceLabel}</Text>
      </View>
      <View style={styles.colQty}>
        <Text>{item.quantityText}</Text>
        {item.billingQuantityText ? <Text style={styles.detail}>{item.billingQuantityText}</Text> : null}
        {item.evidenceText ? <Text style={styles.detail}>{item.evidenceText}</Text> : null}
      </View>
      <View style={styles.colPrice}><Text>{formatMoney(item.unitPrice)}</Text><Text style={styles.detail}>/ {item.billingUnit}</Text></View>
      <Text style={styles.colTotal}>{formatMoney(item.subtotal)}</Text>
    </View>
    {item.mouldingLabels.map((label, index) => <View key={`moulding-${index}`} wrap={false} style={styles.batch}>
      <Text style={styles.detail}>{item.materialName}{item.selectedColor ? ` | ${item.selectedColor}` : ""} - For: {label}</Text>
    </View>)}
    {item.batches.map((batch) => <View key={batch.id} wrap={false} style={styles.batch}>
      <Text style={styles.detail}>
        {item.materialName}{item.sku ? ` | ${item.sku}` : ""}{item.selectedColor ? ` | ${item.selectedColor}` : ""} - {batch.text}
      </Text>
    </View>)}
    </View>
  );
}

function formatMoney(value: number) {
  return Number(value).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
