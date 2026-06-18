import { google } from "googleapis";
import dotenv from "dotenv";

dotenv.config();

const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];

// We keep track of whether a sync is currently in progress to avoid overlapping requests
let isSyncing = false;
// If a sync was requested while another was in progress, we mark it to do one more when done
let pendingSync = false;
let latestState: any = null;

export async function requestSheetSync(state: any) {
  latestState = state;
  if (isSyncing) {
    pendingSync = true;
    return;
  }
  
  await performSync();
}

async function performSync() {
  if (!latestState) return;
  
  isSyncing = true;
  pendingSync = false;
  const stateToSync = latestState;

  try {
    const auth = new google.auth.GoogleAuth({
      keyFile: process.env.GOOGLE_SHEETS_CREDENTIALS_PATH,
      scopes: SCOPES,
    });
    
    const sheets = google.sheets({ version: "v4", auth });
    const spreadsheetId = process.env.GOOGLE_SHEET_ID;

    if (!spreadsheetId || !process.env.GOOGLE_SHEETS_CREDENTIALS_PATH) {
      console.log("No Google Sheet ID or Credentials configured. Skipping sync.");
      isSyncing = false;
      return;
    }

    const meta = await sheets.spreadsheets.get({ spreadsheetId });
    const sheetTitle = meta.data.sheets?.[0].properties?.title || "Hoja 1";

    // Aggregate by seller
    const sellerTotals: Record<string, number> = {};
    for (const card of Object.values(stateToSync.cards)) {
      const c = card as any;
      if (c.sold) {
        const seller = c.seller || "Auxiliar Celular";
        sellerTotals[seller] = (sellerTotals[seller] || 0) + 1;
      }
    }

    // If no sales, skip sync to avoid empty rows
    if (Object.keys(sellerTotals).length === 0) {
      console.log("No sales to sync.");
      isSyncing = false;
      return;
    }

    const fechaHora = new Date().toLocaleString("es-CO");
    const utility = stateToSync.config.utility || 0;
    const price = stateToSync.config.pricePerCard || 0;

    const values: any[][] = [];
    
    // Check if sheet is empty to add headers
    try {
      const currentData = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: `${sheetTitle}!A1:E1`,
      });
      if (!currentData.data.values || currentData.data.values.length === 0 || currentData.data.values[0][0] !== "fecha_hora") {
        values.push(["fecha_hora", "cantidad tablas", "vendedor", "recaudado", "utilidad"]);
      }
    } catch (e) {
      // If error getting data (e.g. sheet empty), just push headers
      values.push(["fecha_hora", "cantidad tablas", "vendedor", "recaudado", "utilidad"]);
    }

    for (const [seller, count] of Object.entries(sellerTotals)) {
      values.push([
        fechaHora,
        count,
        seller,
        count * price,
        utility
      ]);
    }

    // APPEND new data
    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `${sheetTitle}!A:E`,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values },
    });

    console.log("✓ Sincronizado con Google Sheets.");
  } catch (err) {
    console.error("Error sincronizando con Google Sheets:", err);
  } finally {
    isSyncing = false;
    if (pendingSync) {
      // If there were more updates while we were syncing, run once more.
      performSync();
    }
  }
}
