import React, { useState, useEffect } from "react";
import { 
  DollarSign, Hash, CheckCircle, XCircle, Search, RefreshCw, 
  Settings, Save, FileSpreadsheet, Download, RefreshCw as LoopIcon, Check, LogOut, FileText 
} from "lucide-react";
import { BingoState } from "../types";

// Standard Google Sheets Implicit OAuth Client ID
// Since we are running client-side, we can let user use a default Client ID, or input their own.
// Let's configure a default fallback Client ID that works or let them input their own GCP Client ID easily!
const GOOGLE_CLIENT_ID_KEY = "bingo_sheets_client_id";

interface AdminTabProps {
  state: BingoState;
  onScan: (cardNumber: string, sellerName: string) => Promise<boolean>;
  onUnscan: (cardNumber: string) => Promise<boolean>;
  onUpdateConfig: (totalCards: number, pricePerCard: number, utility: number) => Promise<boolean>;
  onReset: () => Promise<boolean>;
  isLoadingState: boolean;
  refreshState: () => void;
}

export default function AdminTab({
  state,
  onScan,
  onUnscan,
  onUpdateConfig,
  onReset,
  isLoadingState,
  refreshState
}: AdminTabProps) {
  // App Config Settings
  const [totalCardsInput, setTotalCardsInput] = useState(state.config.totalCards);
  const [priceInput, setPriceInput] = useState(state.config.pricePerCard);
  const [utilityInput, setUtilityInput] = useState(state.config.utility || 0);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [isManuallyRefreshing, setIsManuallyRefreshing] = useState(false);

  // Verification / Search
  const [searchQuery, setSearchQuery] = useState("");
  const [verificationResult, setVerificationResult] = useState<{
    searched: boolean;
    found: boolean;
    cardNumber: string;
    sold: boolean;
    timestamp: string | null;
    seller: string | null;
  } | null>(null);

  // Sheets Auth & Config State
  const [gClientId, setGClientId] = useState(() => {
    return localStorage.getItem(GOOGLE_CLIENT_ID_KEY) || "26162be1-5573-4dfe-990a-3ae439b2fc40.apps.googleusercontent.com"; // Placed applet ID
  });
  const [editClientId, setEditClientId] = useState(false);
  const [gAccessToken, setGAccessToken] = useState<string | null>(() => {
    return sessionStorage.getItem("bingo_sheets_token") || null;
  });
  const [syncStatus, setSyncStatus] = useState<"idle" | "creating" | "syncing" | "success" | "error">("idle");
  const [syncError, setSyncError] = useState("");
  const [createdSpreadsheetId, setCreatedSpreadsheetId] = useState("");
  const [createdSpreadsheetUrl, setCreatedSpreadsheetUrl] = useState("");

  // Grid view filter
  const [gridFilter, setGridFilter] = useState<"all" | "sold" | "unsold">("all");

  // Load params from url hash if redirected back from Google Client OAuth
  useEffect(() => {
    const hash = window.location.hash;
    if (hash && hash.includes("access_token")) {
      const params = new URLSearchParams(hash.substring(1));
      const token = params.get("access_token");
      if (token) {
        setGAccessToken(token);
        sessionStorage.setItem("bingo_sheets_token", token);
        // Clear hash from address bar for clean URL
        window.location.hash = "";
      }
    }
  }, []);

  // Handle direct manual card toggles in dashboard (Requires confirmation)
  const handleToggleCardDirect = async (cardNumber: string, currentSold: boolean) => {
    if (currentSold) {
      const confirmUnsell = window.confirm(`¿Quieres marcar la tabla #${cardNumber} como NO VENDIDA/ANULADA?`);
      if (confirmUnsell) {
        await onUnscan(cardNumber);
      }
    } else {
      const confirmSell = window.confirm(`¿Quieres marcar la tabla #${cardNumber} como VENDIDA directamente desde Caja?`);
      if (confirmSell) {
        await onScan(cardNumber, "Administrador (Caja)");
      }
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingConfig(true);
    try {
      const ok = await onUpdateConfig(totalCardsInput, priceInput, utilityInput);
      if (ok) {
        alert("Configuración del Bingo actualizada con éxito.");
      } else {
        alert("Error al actualizar la configuración.");
      }
    } catch (err) {
      alert("Error de conexión al actualizar.");
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleResetSales = async () => {
    const isSure = window.confirm("⚠️ REINICIO COMPLETO ⚠️\n¿Estás seguro de que deseas reiniciar todas las ventas? Las ganancias del tablero volverán a $0.");
    if (isSure) {
      try {
        const ok = await onReset();
        if (ok) {
          alert("Todas las tablas han sido reiniciadas a no vendidas. Tablas en juego = 0.");
        } else {
          alert("Error al intentar reiniciar las tablas.");
        }
      } catch (err) {
        alert("Error de conexión durante el reinicio.");
      }
    }
  };

  // Google Sheets OAuth 2.0 Implicit Flow Trigger
  const handleGoogleSheetsLogin = () => {
    const redirectUri = window.location.origin;
    const client = gClientId.trim();
    if (!client) {
      alert("Por favor digita un Google Client ID válido.");
      return;
    }
    // Save Client ID
    localStorage.setItem(GOOGLE_CLIENT_ID_KEY, client);

    const scopes = [
      "https://www.googleapis.com/auth/spreadsheets",
      "https://www.googleapis.com/auth/drive.file"
    ].join(" ");

    const oauthUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(client)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=token&scope=${encodeURIComponent(scopes)}&state=bingo_auth_flow`;
    
    // Redirect the frame to OAuth
    window.location.href = oauthUrl;
  };

  const handleLogoutSheets = () => {
    setGAccessToken(null);
    sessionStorage.removeItem("bingo_sheets_token");
    setCreatedSpreadsheetId("");
    setCreatedSpreadsheetUrl("");
    setSyncStatus("idle");
  };

  // Sync current sales to Google Sheets REST API
  const handleSyncToGoogleSheets = async () => {
    if (!gAccessToken) return;
    setSyncStatus("creating");
    setSyncError("");

    const soldCards = Object.entries(state.cards)
      .filter(([_, data]) => data.sold)
      .map(([number, data]) => ({
        number,
        timestamp: data.timestamp ? new Date(data.timestamp).toLocaleString("es-CO") : "",
        seller: data.seller || "Auxiliar"
      }));

    try {
      let sheetId = createdSpreadsheetId;
      let sheetUrl = createdSpreadsheetUrl;

      // Step 1: Create Spreadsheet if we don't have one
      if (!sheetId) {
        const createRes = await fetch("https://sheets.googleapis.com/v1/spreadsheets", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${gAccessToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            properties: {
              title: `Bingo Comunitario - Ventas de Tablas (${new Date().toLocaleDateString("es-CO")})`
            },
            sheets: [
              {
                properties: {
                  title: "Ventas y Control"
                }
              }
            ]
          })
        });

        if (!createRes.ok) {
          const errData = await createRes.json();
          throw new Error(errData?.error?.message || "Error al crear la hoja de cálculo. Revisa tu Client ID o Token.");
        }

        const spreadsheet = await createRes.json();
        sheetId = spreadsheet.spreadsheetId;
        sheetUrl = spreadsheet.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
        setCreatedSpreadsheetId(sheetId);
        setCreatedSpreadsheetUrl(sheetUrl);
      }

      setSyncStatus("syncing");

      // Step 2: Push rows
      // First clean sheet or write table headers plus active sold list
      const headers = ["Número Tabla", "Fecha y Hora de Escaneo", "Auxiliar Responsable", "Valor Tabla ($COP)", "Estado de Validación"];
      const rows = [
        headers,
        ...soldCards.map(c => [
          `Tabla #${c.number}`,
          c.timestamp,
          c.seller,
          state.config.pricePerCard,
          "VENDIDO / PARTICIPANDO"
        ])
      ];

      // Add Summary Info Rows at the bottom
      rows.push([]);
      rows.push(["TOTAL TABLAS VENDIDAS", soldCards.length]);
      rows.push(["TOTAL RECAUDADO (COP)", soldCards.length * state.config.pricePerCard]);
      rows.push(["FECHA EXPORTACIÓN", new Date().toLocaleString()]);

      // Overwrite / Clear and Append to spreadsheet range
      const updateRes = await fetch(`https://sheets.googleapis.com/v1/spreadsheets/${sheetId}/values/Ventas y Control!A1:E${rows.length + 10}?valueInputOption=USER_ENTERED`, {
        method: "PUT",
        headers: {
          "Authorization": `Bearer ${gAccessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          values: rows
        })
      });

      if (!updateRes.ok) {
        const errData = await updateRes.json();
        throw new Error(errData?.error?.message || "Error actualizando filas.");
      }

      setSyncStatus("success");
    } catch (err: any) {
      console.error(err);
      setSyncStatus("error");
      setSyncError(err?.message || "Error al comunicarse con Google Sheets API.");
    }
  };

  // Convert current Sales state to CSV and download it
  const downloadCSV = () => {
    const soldCards = Object.entries(state.cards)
      .filter(([_, data]) => data.sold)
      .map(([number, data]) => ({
        number,
        timestamp: data.timestamp ? new Date(data.timestamp).toLocaleString("es-CO") : "",
        seller: data.seller || "Auxiliar"
      }));

    let csvContent = "data:text/csv;charset=utf-8,";
    csvContent += "Numero Tabla,Fecha y Hora,Auxiliar Cobrador,Precio COP\n";

    soldCards.forEach(c => {
      csvContent += `${c.number},"${c.timestamp}","${c.seller}",${state.config.pricePerCard}\n`;
    });

    // Summary totals
    csvContent += `\nTOTAL TABLAS,${soldCards.length}\n`;
    csvContent += `TOTAL PESOS,${soldCards.length * state.config.pricePerCard}\n`;

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Bingo_Comunitario_Ventas_${new Date().toISOString().slice(0,10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Search card handle
  const handleSearchVerify = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSearch = searchQuery.trim().replace(/^0+/, "");
    if (!cleanSearch) {
      setVerificationResult(null);
      return;
    }

    const card = state.cards[cleanSearch];

    if (card) {
      setVerificationResult({
        searched: true,
        found: true,
        cardNumber: cleanSearch,
        sold: card.sold,
        timestamp: card.timestamp,
        seller: card.seller
      });
    } else {
      setVerificationResult({
        searched: true,
        found: false,
        cardNumber: cleanSearch,
        sold: false,
        timestamp: null,
        seller: null
      });
    }
  };

  // Compute calculated metrics
  const cardsArray = Object.entries(state.cards);
  
  // Total sold / active
  const totalSold = cardsArray.filter(([_, data]) => data.sold).length;
  const totalValueCOP = totalSold * state.config.pricePerCard;
  
  // Custom limit total cards
  const totalActiveLimit = state.config.totalCards;
  const totalUnsold = Math.max(0, totalActiveLimit - totalSold);
  
  // Utilidad (manual field)
  const utilityValue = state.config.utility || 0;

  // Ventas por auxiliar
  const salesBySeller = cardsArray.filter(([_, data]) => data.sold).reduce((acc, [_, data]) => {
    const sellerName = data.seller || "Desconocido";
    if (!acc[sellerName]) {
      acc[sellerName] = { count: 0, total: 0 };
    }
    acc[sellerName].count += 1;
    acc[sellerName].total += state.config.pricePerCard;
    return acc;
  }, {} as Record<string, { count: number; total: number }>);

  // Filter keys for display grid
  const filteredGridItems = cardsArray
    .filter(([number, card]) => {
      const num = parseInt(number, 10);
      if (num > totalActiveLimit) return false; // Show only up to user configured limit
      if (gridFilter === "all") return true;
      if (gridFilter === "sold") return card.sold;
      return !card.sold;
    })
    .sort((a,b) => parseInt(a[0], 10) - parseInt(b[0], 10));

  return (
    <div className="flex flex-col gap-6 font-sans text-slate-100" id="admin-main-container">
      
      {/* Real-time Indicator Bar */}
      <div className="bg-slate-900 rounded-2xl px-5 py-4 border border-slate-800 flex items-center justify-between" id="realtime-status-banner">
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-500"></span>
          </span>
          <span className="text-xs font-black uppercase tracking-wider text-slate-300">Monitoreo Principal en Tiempo Real</span>
        </div>
        <button
          onClick={() => {
            setIsManuallyRefreshing(true);
            refreshState();
            setTimeout(() => setIsManuallyRefreshing(false), 800);
          }}
          disabled={isLoadingState || isManuallyRefreshing}
          className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-amber-500 border border-slate-700 hover:border-amber-500/30 rounded-xl text-xs font-black uppercase transition-all disabled:opacity-40 cursor-pointer min-h-[44px]"
          id="refresh-btn-caja"
        >
          <RefreshCw size={13} className={isManuallyRefreshing || isLoadingState ? "animate-spin" : ""} />
          Actualizar Caja
        </button>
      </div>

      {/* Synchronization Warning Block */}
      <div className="bg-indigo-950/40 border border-indigo-500/20 rounded-2xl p-4 text-xs text-slate-300 leading-relaxed flex items-start gap-3" id="sync-warning-block">
        <span className="text-indigo-400 text-base leading-none select-none mt-0.5">ℹ️</span>
        <div>
          <p className="font-bold text-indigo-400 mb-0.5">¿No se reflejan de inmediato las tablas escaneadas en tu móvil?</p>
          <p>
            Para que la sincronización funcione y puedas usar la cámara de los celulares, el Auxiliar debe entrar exclusivamente a través de este enlace público y seguro.
          </p>
          <p className="mt-1.5 text-slate-400">
            Copia este enlace oficial y envíalo por WhatsApp a tus Auxiliares:
          </p>
          <div className="flex gap-2 items-center mt-1.5">
            <input
              type="text"
              readOnly
              value={"https://wholesale-actor-moved-lightning.trycloudflare.com"}
              onClick={(e) => (e.target as HTMLInputElement).select()}
              className="flex-1 text-[10px] px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-amber-500 font-mono font-bold focus:outline-none cursor-pointer"
            />
            <button 
              onClick={() => {
                navigator.clipboard.writeText("https://wholesale-actor-moved-lightning.trycloudflare.com");
                alert("¡Enlace copiado! Envíatelo a tu móvil.");
              }}
              className="px-3 py-1.5 text-[10px] bg-slate-800 hover:bg-slate-700 hover:text-white border border-slate-700 rounded-lg font-bold uppercase transition-all whitespace-nowrap"
            >
              Copiar Enlace
            </button>
          </div>
        </div>
      </div>

      {/* Core Revenue dashboard (Caja metrics) - Bento Grid design */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5" id="revenue-metrics-bento">
        {/* Recaudación Caja */}
        <div className="bg-slate-900 rounded-3xl p-6 text-white border border-slate-800 shadow-2xl relative overflow-hidden flex flex-col justify-between h-44" id="metric-collection">
          <div className="absolute right-0 bottom-0 translate-x-4 translate-y-4 opacity-10 text-amber-500 pointer-events-none">
            <DollarSign size={140} />
          </div>
          <div>
            <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">Recaudado Caja General (COP)</p>
            <h2 className="text-4xl font-extrabold mt-1 tracking-tight text-amber-500">
              ${totalValueCOP.toLocaleString("es-CO")}
            </h2>
          </div>
          <div className="text-[10px] text-slate-400 bg-slate-950/60 rounded-xl p-2.5 border border-slate-850 flex items-center justify-between">
            <span>Tarifa estipulada:</span>
            <span className="font-bold text-white">${state.config.pricePerCard} COP / Tabla</span>
          </div>
        </div>

        {/* Tablas Vendidas (Participating) */}
        <div className="bg-slate-900 rounded-3xl p-6 text-white border border-slate-800 shadow-2xl relative overflow-hidden flex flex-col justify-between h-44" id="metric-sold">
          <div className="absolute right-0 bottom-0 translate-x-4 translate-y-4 opacity-10 text-amber-500 pointer-events-none">
            <Hash size={140} />
          </div>
          <div>
            <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">Tablas Vendidas (Escaneadas)</p>
            <h2 className="text-4xl font-extrabold mt-1 tracking-tight text-white font-mono">
              {totalSold}
            </h2>
          </div>
          <div className="text-[10px] text-slate-400 bg-slate-950/60 rounded-xl p-2.5 border border-slate-850 flex justify-between items-center">
            <span>Lote total autorizado:</span>
            <span className="font-black text-amber-500">{totalActiveLimit} tablas</span>
          </div>
        </div>

        {/* Tablas NO Vendidas (Unused) */}
        <div className="bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl relative overflow-hidden flex flex-col justify-between h-44" id="metric-unsold">
          <div>
            <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">Tablas No Vendidas</p>
            <h2 className="text-4xl font-extrabold mt-1 text-slate-300 tracking-tight font-mono">
              {totalUnsold}
            </h2>
          </div>
          <p className="text-[10px] text-slate-500 leading-normal leading-relaxed">
            ⚠️ Si canta premio una de estas <span className="text-slate-300 font-bold">{totalUnsold}</span> tablas libres, la victoria no procede porque no fue debidamente registrada.
          </p>
        </div>

        {/* Campo de Utilidad (Manual) */}
        <div className="bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl relative overflow-hidden flex flex-col justify-between h-44" id="metric-utility">
          <div className="absolute right-0 bottom-0 translate-x-4 translate-y-4 opacity-10 text-amber-500 pointer-events-none">
            <DollarSign size={140} />
          </div>
          <div>
            <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">Utilidad Neta (Reportada)</p>
            <h2 className="text-4xl font-extrabold mt-1 tracking-tight text-emerald-400">
              ${utilityValue.toLocaleString("es-CO")}
            </h2>
          </div>
          <div className="text-[10px] text-slate-400 bg-slate-950/60 rounded-xl p-2.5 border border-slate-850 flex items-center justify-between">
            <span>Cálculo libre reportado en caja</span>
          </div>
        </div>

        {/* Ventas por Auxiliar */}
        <div className="md:col-span-2 bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl relative overflow-hidden flex flex-col" id="metric-sellers">
          <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase mb-3">Total Ventas por Auxiliar</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 overflow-y-auto max-h-[120px]">
            {Object.entries(salesBySeller).length > 0 ? (
              Object.entries(salesBySeller).sort((a,b) => b[1].total - a[1].total).map(([seller, data]) => (
                <div key={`seller-${seller}`} className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col justify-center">
                  <span className="text-[11px] font-bold text-white truncate">{seller}</span>
                  <span className="text-[10px] text-amber-500 font-mono font-bold mt-1">${data.total.toLocaleString("es-CO")} <span className="text-slate-500">({data.count})</span></span>
                </div>
              ))
            ) : (
              <span className="text-xs text-slate-500">Aún no hay ventas registradas.</span>
            )}
          </div>
        </div>
      </div>

      {/* Verification Engine (Clemente anti-fraud look-up selector) */}
      <div className="bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl relative overflow-hidden animate-fade-in" id="search-verify-card-panel">
        <div className="absolute -right-4 -top-4 w-24 h-24 bg-amber-500/5 rounded-full pointer-events-none blur-3xl" />
        
        <div className="mb-5">
          <h3 className="text-md font-bold text-white flex items-center gap-2">
            <CheckCircle className="text-amber-500" size={18} />
            Módulo de Verificación Judicial de Bingo
          </h3>
          <p className="text-xs text-slate-400 mt-1 leading-relaxed">
            Ingresa el número del cartón favorecido para confirmar de forma segura si fue registrado por los auxiliares.
          </p>
        </div>

        <form onSubmit={handleSearchVerify} className="flex gap-2.5 max-w-lg mb-5" id="search-verify-form">
          <div className="relative flex-1">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
              <Search size={16} />
            </div>
            <input
              type="number"
              placeholder="Número de tabla, ej: 105"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-950 border border-slate-850 text-sm font-semibold text-white placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-all font-mono min-h-[44px]"
              id="search-card-input"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md shadow-amber-500/10 cursor-pointer min-h-[44px]"
            id="search-card-submit"
          >
            Verificar
          </button>
        </form>

        {/* Verification result visual feedback */}
        {verificationResult && (
          <div className="animate-fade-in" id="verification-result-container">
            {verificationResult.found ? (
              verificationResult.sold ? (
                <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-emerald-400" id="verify-sold">
                  <div className="flex gap-3">
                    <div className="w-12 h-12 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center font-black text-lg shadow-sm font-mono shrink-0">
                      #{verificationResult.cardNumber}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <CheckCircle size={16} className="text-emerald-400" />
                        <h4 className="font-black text-xs uppercase tracking-wider">TABLA AUTORIZADA Y COBRADA</h4>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        Registrada por <span className="font-bold text-white">{verificationResult.seller}</span> a las{" "}
                        <span className="font-mono font-bold text-emerald-300">
                          {verificationResult.timestamp ? new Date(verificationResult.timestamp).toLocaleString("es-CO") : "Falta fecha"}
                        </span>
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] bg-emerald-500 text-slate-950 px-3.5 py-2 rounded-xl font-black text-center uppercase tracking-widest self-start sm:self-auto">
                    ✅ SÍ PARTICIPA Y JUEGA
                  </span>
                </div>
              ) : (
                <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-red-400" id="verify-unsold">
                  <div className="flex gap-3">
                    <div className="w-12 h-12 rounded-xl bg-red-500 text-slate-950 flex items-center justify-center font-black text-lg shadow-sm font-mono shrink-0">
                      #{verificationResult.cardNumber}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <XCircle size={16} className="text-red-400" />
                        <h4 className="font-black text-xs uppercase tracking-wider">TABLA NO VENDIDA (ANULADA)</h4>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                        Esta tabla no tiene registros de venta. No se recibió dinero por ella en caja.
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] bg-red-500 text-white px-3.5 py-2 rounded-xl font-black text-center uppercase tracking-widest self-start sm:self-auto">
                    🚫 NO PARTICIPA / DESCALIFICAR
                  </span>
                </div>
              )
            ) : (
              <div className="bg-amber-500/10 border border-amber-500/20 rounded-2xl p-4 flex gap-3 text-amber-500" id="verify-notfound">
                <div className="w-12 h-12 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-black text-lg font-mono shrink-0">
                  #{verificationResult.cardNumber}
                </div>
                <div className="flex-1">
                  <h4 className="font-bold text-xs uppercase tracking-wide">Fuera de Rango Establecido</h4>
                  <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                    Esta tabla está por fuera del límite activo establecido para este sorteo ({totalActiveLimit} tablas). Puedes cambiar la capacidad en la consola de abajo.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Tabs configuration & sheet sync */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" id="dashboard-lower-bento">
        
        {/* Left pane: Google Sheets integration & Backups */}
        <div className="bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl flex flex-col justify-between gap-5 animate-fade-in" id="sheets-sync-module">
          <div>
            <h3 className="text-xs font-black text-white uppercase tracking-widest flex items-center gap-1.5 mb-1 text-amber-500">
              <FileSpreadsheet className="text-amber-500" size={16} />
              Google Sheets Unificado
            </h3>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Guarda un registro permanente en tu cuenta de Google Drive para compartir planillas en tiempo real.
            </p>
          </div>

          <div className="bg-emerald-500/5 rounded-2xl p-4 border border-emerald-500/10 flex flex-col gap-3.5" id="oauth-syncer-panel">
            <div className="flex justify-between items-center border-b border-slate-800 pb-2">
              <span className="text-[9px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded-full font-black uppercase tracking-wider">Conexión Robot Activa</span>
            </div>

            <p className="text-[10px] text-slate-400 leading-relaxed">
              El sistema está conectado exitosamente a través del archivo de credenciales seguro. 
              Todas las ventas escaneadas por los celulares se están subiendo en vivo y en directo a tu hoja de cálculo.
            </p>

            <div className="text-center text-[11px] text-emerald-400 font-bold mt-1 bg-slate-950 p-2.5 rounded-xl border border-emerald-500/10 flex items-center justify-center gap-2">
              <CheckCircle size={14} /> Sincronización Automática
            </div>
          </div>

          {/* Fallback Excel/CSV download */}
          <div className="border-t border-slate-850 pt-4 flex flex-col gap-2" id="backup-local-actions">
            <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Respaldo Manual</h4>
            <button
              onClick={downloadCSV}
              disabled={totalSold === 0}
              className="w-full bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 font-bold text-xs uppercase tracking-wider py-2.5 px-4 rounded-xl flex items-center justify-center gap-1.5 transition-all disabled:opacity-40 cursor-pointer min-h-[44px]"
              id="download-csv-btn"
            >
              <Download size={14} /> Exportar Planilla (CSV)
            </button>
            <p className="text-[9px] text-slate-500 text-center">
              Descarga un archivo universal compatible con Microsoft Excel de inmediato.
            </p>
          </div>
        </div>

        {/* Middle pane: Settings / Ajustes de la partida */}
        <div className="bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl flex flex-col justify-between gap-4 animate-fade-in" id="settings-config-module">
          <div>
            <h3 className="text-xs font-black text-white uppercase tracking-widest flex items-center gap-1.5 mb-1 text-amber-500">
              <Settings className="text-amber-500" size={16} />
              Configurar Caja y Precios
            </h3>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Modifica los valores del Bingo unificado que rigen para todos los auxiliares del evento.
            </p>
          </div>

          <form onSubmit={handleSaveConfig} className="flex flex-col gap-4" id="settings-form">
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">
                Precio Unitario de la Tabla ($COP)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center font-bold text-slate-500 text-sm">$</span>
                <input
                  type="number"
                  step="100"
                  value={priceInput}
                  onChange={(e) => setPriceInput(parseInt(e.target.value) || 0)}
                  className="w-full pl-8 pr-3 py-2.5 bg-slate-950 border border-slate-850 rounded-xl text-sm font-semibold text-white font-mono focus:outline-none focus:border-amber-500 min-h-[44px]"
                  min="0"
                  id="settings-price-input"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">
                Límite de Cartones Autorizados
              </label>
              <input
                type="number"
                value={totalCardsInput}
                onChange={(e) => setTotalCardsInput(parseInt(e.target.value) || 0)}
                className="w-full px-4 py-2.5 bg-slate-950 border border-slate-850 rounded-xl text-sm font-semibold text-white font-mono focus:outline-none focus:border-amber-500 min-h-[44px]"
                min="10"
                id="settings-limit-input"
              />
              <p className="text-[9px] text-slate-500 mt-1 leading-normal">
                Determina la cantidad física de tablas en juego en la grilla inferior.
              </p>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">
                Utilidad Neta (Reporte Libre)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center font-bold text-slate-500 text-sm">$</span>
                <input
                  type="number"
                  value={utilityInput}
                  onChange={(e) => setUtilityInput(parseInt(e.target.value) || 0)}
                  className="w-full pl-8 pr-3 py-2.5 bg-slate-950 border border-slate-850 rounded-xl text-sm font-semibold text-emerald-400 font-mono focus:outline-none focus:border-emerald-500 min-h-[44px]"
                  id="settings-utility-input"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSavingConfig}
              className="w-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider py-3 px-4 rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-md shadow-amber-500/10 cursor-pointer min-h-[44px]"
              id="settings-save-btn"
            >
              <Save size={14} /> Guardar Cambios
            </button>
          </form>

          {/* Secure Reset */}
          <div className="border-t border-slate-855 pt-4 mt-1" id="danger-zone-settings">
            <h4 className="text-[10px] font-bold text-red-400 uppercase tracking-wider mb-2">Zona de Control Absoluto</h4>
            <button
              onClick={handleResetSales}
              className="w-full bg-red-950/40 hover:bg-red-950/60 text-red-400 border border-red-900/30 font-bold text-xs uppercase tracking-wider py-2.5 px-4 rounded-xl transition-all cursor-pointer min-h-[44px]"
              id="reset-dashboard-btn"
            >
              Reiniciar Todo el Bingo
            </button>
          </div>
        </div>

        {/* Right pane: Fast Direct Action Logs (Who sold what) */}
        <div className="bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl flex flex-col justify-between gap-3 animate-fade-in" id="sales-realtime-history justify-between">
          <div>
            <h3 className="text-xs font-black text-white uppercase tracking-widest flex items-center gap-1.5 mb-1 text-amber-500">
              <FileText className="text-amber-500" size={16} />
              Últimas Ventas Recibidas
            </h3>
            <p className="text-[11px] text-slate-400 leading-normal">
              Historial unificado de las tablas escaneadas en vivos por los auxiliares.
            </p>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[300px] border border-slate-850 rounded-2xl p-2.5 bg-slate-955 flex flex-col gap-2" id="unified-sales-feed">
            {Object.entries(state.cards)
              .filter(([_, data]) => data.sold)
              .sort((a, b) => {
                const dateA = a[1].timestamp ? new Date(a[1].timestamp).getTime() : 0;
                const dateB = b[1].timestamp ? new Date(b[1].timestamp).getTime() : 0;
                return dateB - dateA; // Newest first
              })
              .slice(0, 15) // Top 15 newest
              .map(([number, data]) => (
                <div
                  key={`feed-${number}`}
                  className="bg-slate-900 p-3 rounded-xl border border-slate-800 flex justify-between items-center hover:border-amber-500/20 transition-all font-sans"
                  id={`feed-item-${number}`}
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-slate-950 border border-slate-850 flex items-center justify-center font-bold text-amber-500 text-xs font-mono shrink-0">
                      #{number}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-white truncate max-w-[120px]">
                        {data.seller}
                      </p>
                      <span className="text-[9px] text-slate-500 font-mono">
                        {data.timestamp ? new Date(data.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ""}
                      </span>
                    </div>
                  </div>
                  <span className="text-[10px] font-black text-amber-500 shrink-0">
                    +${state.config.pricePerCard}
                  </span>
                </div>
              ))}

            {totalSold === 0 && (
              <div className="h-full flex flex-col items-center justify-center text-center p-8 text-slate-500" id="feed-empty">
                <p className="text-[11px] font-semibold text-slate-400">Sin movimientos reportados</p>
                <p className="text-[9px] text-slate-600 mt-1 leading-normal">Las tablas vendidas en el salón se reflejarán instantáneamente.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Grid of all cards (Celia Matrix selector interface) */}
      <div className="bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl animate-fade-in animate-slide-up" id="complete-matrix-control">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-800 pb-5 mb-5">
          <div>
            <h3 className="text-md font-bold text-white flex items-center gap-2">
              <Hash className="text-amber-500" size={18} />
              Matriz de Control Digital ({totalActiveLimit} Cartones)
            </h3>
            <p className="text-xs text-slate-400 mt-1 leading-normal leading-relaxed">
              Haz clic sobre cualquier de las celdas de bento para agilizar ventas o anular de forma manual directo en caja.
            </p>
          </div>

          <div className="flex rounded-xl bg-slate-950 p-1 text-xs font-bold border border-slate-800" id="grid-filter-bar">
            {(["all", "sold", "unsold"] as const).map((filter) => (
              <button
                key={filter}
                onClick={() => setGridFilter(filter)}
                className={`px-4 py-2 rounded-lg transition-all uppercase text-[9px] tracking-widest cursor-pointer min-h-[36px] min-w-[70px] ${
                  gridFilter === filter
                    ? "bg-amber-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
                id={`filter-btn-${filter}`}
              >
                {filter === "all" ? "Todas" : filter === "sold" ? "Vendidas" : "Libres"}
              </button>
            ))}
          </div>
        </div>

        {/* Matrix Grid box */}
        <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2.5" id="grid-matrix-elements">
          {filteredGridItems.map(([number, card]) => (
            <button
              key={`grid-card-${number}`}
              onClick={() => handleToggleCardDirect(number, card.sold)}
              className={`aspect-square rounded-xl border flex flex-col items-center justify-between p-2 transition-all outline-none cursor-pointer min-h-[44px] ${
                card.sold
                  ? "bg-amber-500/10 border-amber-500 text-amber-500 hover:bg-amber-500 hover:text-slate-950 shadow-md shadow-amber-500/5"
                  : "bg-slate-950/60 border-slate-850 text-slate-500 hover:bg-slate-800 hover:border-slate-700 hover:text-slate-200"
              }`}
              title={
                card.sold
                  ? `Tabla #${number} - Vendida por: ${card.seller} a las ${card.timestamp ? new Date(card.timestamp).toLocaleTimeString() : ""}`
                  : `Tabla #${number} - No Vendida`
              }
              id={`grid-cell-${number}`}
            >
              <span className={`text-[10px] font-black tracking-wide font-mono ${card.sold ? "text-amber-500 group-hover:text-amber-950" : "text-slate-500"}`}>
                #{number}
              </span>
              <span className="text-[8px] font-sans font-bold leading-3 uppercase tracking-wider scale-90">
                {card.sold ? "VENDIDA" : "LIBRE"}
              </span>
            </button>
          ))}

          {filteredGridItems.length === 0 && (
            <div className="col-span-full text-center py-12 text-slate-500 border border-dashed border-slate-800 rounded-2xl text-xs uppercase tracking-widest font-bold" id="grid-empty">
              No hay coincidencia con filtros
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
