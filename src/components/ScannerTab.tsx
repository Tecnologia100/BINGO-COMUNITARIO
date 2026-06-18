import React, { useState, useEffect, useRef } from "react";
import { Html5Qrcode } from "html5-qrcode";
import { Play, Square, CheckSquare, Plus, AlertCircle, Volume2, VolumeX, Landmark, RefreshCw, Trash2 } from "lucide-react";
import { BingoState } from "../types";

interface ScannerTabProps {
  state: BingoState;
  onScan: (cardNumber: string, sellerName: string) => Promise<boolean>;
  onUnscan: (cardNumber: string) => Promise<boolean>;
  sellerName: string;
}

export default function ScannerTab({ state, onScan, onUnscan, sellerName }: ScannerTabProps) {
  const [isRunning, setIsRunning] = useState(false);
  const [manualNumber, setManualNumber] = useState("");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const mySessionScans = Object.entries(state.cards)
    .filter(([_, card]) => card.sold && card.seller === sellerName)
    .sort((a, b) => new Date(b[1].timestamp || 0).getTime() - new Date(a[1].timestamp || 0).getTime())
    .map(([number, card]) => ({
      number,
      time: card.timestamp ? new Date(card.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ""
    }));

  const qrCodeInstanceRef = useRef<Html5Qrcode | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);

  // Play audio sound on scan success
  const playBeep = (type: "success" | "error") => {
    if (!soundEnabled) return;
    try {
      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      const ctx = audioContextRef.current;
      if (ctx.state === "suspended") {
        ctx.resume();
      }

      if (type === "success") {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = "sine";
        osc.frequency.setValueAtTime(1000, ctx.currentTime); // High pitch beep
        gain.gain.setValueAtTime(0.1, ctx.currentTime);
        osc.start();
        osc.stop(ctx.currentTime + 0.15);
      } else {
        // Low pitch warning bleep-bleep
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(150, ctx.currentTime);
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        osc.start();
        osc.stop(ctx.currentTime + 0.3);
      }
    } catch (e) {
      console.warn("Audio Context beep failed", e);
    }
  };

  // Start Camera QR Code scanner
  const startScanner = async () => {
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const html5QrCode = new Html5Qrcode("reader-element");
      qrCodeInstanceRef.current = html5QrCode;

      await html5QrCode.start(
        { facingMode: "environment" },
        {
          fps: 10,
          qrbox: (width, height) => {
            const size = Math.min(width, height) * 0.7;
            return { width: size, height: size };
          },
        },
        async (decodedText) => {
          // Parse number from scanned barcode text
          // Barcodes can be "TABLA 123", "00123", or just "123"
          const extractedNumber = decodedText.replace(/\D/g, "");
          if (extractedNumber) {
            handleCardRegister(extractedNumber);
          } else {
            playBeep("error");
            setErrorMsg(`Código escaneado no contiene números: ${decodedText}`);
          }
        },
        () => {
          // Quietly handle scan failure/looking
        }
      );
      setIsRunning(true);
    } catch (err: any) {
      console.error(err);
      setErrorMsg("No se pudo iniciar la cámara. Revisa los permisos de la cámara en el navegador.");
    }
  };

  const stopScanner = async () => {
    if (qrCodeInstanceRef.current && qrCodeInstanceRef.current.isScanning) {
      try {
        await qrCodeInstanceRef.current.stop();
        qrCodeInstanceRef.current = null;
      } catch (err) {
        console.error("Failed to stop camera:", err);
      }
    }
    setIsRunning(false);
  };

  // Turn off scanner on unmount
  useEffect(() => {
    return () => {
      if (qrCodeInstanceRef.current) {
        qrCodeInstanceRef.current.stop().catch(console.error);
      }
    };
  }, []);

  const handleCardRegister = async (cardNumberStr: string) => {
    const cardNum = cardNumberStr.trim().replace(/^0+/, ""); // Remove leading zeros for canonical presentation
    if (!cardNum) return;

    setIsSubmitting(true);
    setErrorMsg("");
    setSuccessMsg("");

    // Check client-side if already sold to prevent double-warning
    const isAlreadySold = state.cards[cardNum]?.sold;

    if (isAlreadySold) {
      playBeep("error");
      setErrorMsg(`La tabla #${cardNum} ya fue vendida previamente!`);
      setIsSubmitting(false);
      return;
    }

    try {
      const ok = await onScan(cardNum, sellerName);
      if (ok) {
        playBeep("success");
        setSuccessMsg(`¡Tabla #${cardNum} vendida con éxito!`);
        setManualNumber("");
      } else {
        playBeep("error");
        setErrorMsg(`La tabla #${cardNum} no pudo ser registrada.`);
      }
    } catch (err: any) {
      playBeep("error");
      setErrorMsg("Error de conexión al servidor");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualNumber) return;
    handleCardRegister(manualNumber);
  };

  const handleRemoveScan = async (cardNum: string) => {
    const confirmRestore = window.confirm(`¿Seguro que deseas anular/cancelar la venta de la tabla #${cardNum}?`);
    if (!confirmRestore) return;

    try {
      const ok = await onUnscan(cardNum);
      if (ok) {
        setSuccessMsg(`Se anuló el registro de la tabla #${cardNum}.`);
      } else {
        setErrorMsg("No se pudo anular el registro de la tabla.");
      }
    } catch (err) {
      setErrorMsg("Error de conexión al anular tabla.");
    }
  };

  const sessionTotalCOP = mySessionScans.length * state.config.pricePerCard;

  return (
    <div className="flex flex-col gap-6 max-w-md mx-auto" id="scanner-view-container">
      {/* Upper Status Guard */}
      <div className="bg-slate-900 rounded-3xl p-5 border border-slate-800 shadow-xl" id="aux-profile-header">
        <div className="flex justify-between items-center">
          <div>
            <p className="text-[10px] font-bold tracking-widest uppercase text-amber-500">Auxiliar de Venta</p>
            <h2 className="text-xl font-black text-white">{sellerName || "Sin Nombre"}</h2>
          </div>
          <button
            onClick={() => setSoundEnabled(!soundEnabled)}
            className={`p-3 rounded-2xl border transition-all cursor-pointer min-h-[44px] min-w-[44px] flex items-center justify-center ${
              soundEnabled
                ? "bg-amber-500/10 border-amber-500/30 text-amber-500"
                : "bg-slate-850 border-slate-800 text-slate-500"
            }`}
            title={soundEnabled ? "Desactivar Pitido" : "Activar Pitido"}
            id="sound-toggle-btn"
          >
            {soundEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
        </div>
      </div>

      {/* Main Camera & Scanner Action Card */}
      <div className="bg-slate-900 rounded-3xl overflow-hidden border border-slate-800 shadow-2xl flex flex-col" id="scanner-core-panel">
        <div className="p-4 bg-slate-900/80 border-b border-slate-800 flex justify-between items-center">
          <span className="text-xs font-bold text-slate-300 flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${isRunning ? "bg-red-500 animate-pulse" : "bg-slate-700"}`} />
            Escáner Activo
          </span>
          <button
            onClick={isRunning ? stopScanner : startScanner}
            className={`px-5 py-2.5 rounded-xl text-xs font-black tracking-wider uppercase transition-all flex items-center gap-2 cursor-pointer min-h-[44px] ${
              isRunning
                ? "bg-red-500/10 border border-red-500/30 text-red-500 hover:bg-red-500/20"
                : "bg-amber-500 text-slate-950 hover:bg-amber-400 shadow-lg shadow-amber-500/10"
            }`}
            id="scanner-control-toggle"
          >
            {isRunning ? (
              <>
                <Square size={13} fill="currentColor" /> Detener Lector
              </>
            ) : (
              <>
                <Play size={13} fill="currentColor" /> Encender Lector
              </>
            )}
          </button>
        </div>

        {/* Camera Stage Viewport */}
        <div className="relative bg-slate-950 border-b border-slate-800 aspect-square flex flex-col items-center justify-center p-2" id="camera-viewport-holder">
          <div id="reader-element" className="w-full h-full rounded-2xl overflow-hidden" />
          
          {!isRunning && (
            <div className="absolute inset-x-2 inset-y-2 bg-slate-950 rounded-2xl flex flex-col items-center justify-center text-center p-6 text-slate-500 z-10">
              <div className="w-16 h-16 rounded-full bg-slate-900 flex items-center justify-center border border-slate-800 animate-pulse">
                <CheckSquare size={30} className="text-amber-500" />
              </div>
              <div className="mt-4">
                <p className="font-bold text-slate-200 text-sm">Cámara en espera</p>
                <p className="text-xs text-slate-400 max-w-[250px] mx-auto mt-1 leading-relaxed">
                  Presiona el botón de arriba y apunta la cámara al código de barras o código QR de la tabla.
                </p>
              </div>
            </div>
          )}

          {isRunning && (
            <div className="absolute top-4 left-4 bg-slate-950/80 backdrop-blur-md px-3 py-1.5 rounded-xl border border-amber-500/20 text-[10px] text-amber-500 font-bold tracking-widest flex items-center gap-2 z-20">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
              TRANSMITIENDO EN VIVO
            </div>
          )}
        </div>

        {/* Feedback Area */}
        {errorMsg && (
          <div className="bg-red-500/10 border-b border-red-500/20 px-4 py-3.5 text-red-400 text-xs flex items-start gap-2 animate-fade-in" id="scanner-error">
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="bg-emerald-500/10 border-b border-emerald-500/20 px-4 py-3.5 text-emerald-400 text-xs flex items-start gap-2 animate-fade-in" id="scanner-success">
            <CheckSquare size={16} className="mt-0.5 shrink-0 text-emerald-400" />
            <span className="font-bold">{successMsg}</span>
          </div>
        )}

        {/* Manual Digit Entry (For damaged barcodes) */}
        <form onSubmit={handleManualSubmit} className="p-5 bg-slate-950/30" id="manual-form">
          <label className="block text-[10px] font-bold text-slate-400 mb-2 uppercase tracking-wider">
            ¿Código Dañado? Digita Manualmente
          </label>
          <div className="flex gap-2">
            <input
              type="number"
              placeholder="Ej: 145"
              value={manualNumber}
              onChange={(e) => setManualNumber(e.target.value)}
              className="flex-1 px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-sm font-semibold text-white placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-all font-mono min-h-[44px]"
              disabled={isSubmitting}
              min="1"
              max="9999"
              id="manual-input-box"
            />
            <button
              type="submit"
              disabled={!manualNumber || isSubmitting}
              className="px-5 py-3 bg-slate-800 hover:bg-slate-750 text-amber-500 border border-slate-700 hover:border-amber-500/40 rounded-xl text-xs font-black uppercase transition-all flex items-center gap-1 shrink-0 disabled:opacity-40 min-h-[44px] cursor-pointer"
              id="manual-input-submit"
            >
              <Plus size={16} />
              Agregar
            </button>
          </div>
        </form>
      </div>

      {/* Private Cash Register summary (For Auxiliar Only) */}
      <div className="bg-slate-900 rounded-3xl p-6 text-white border border-slate-800 shadow-2xl relative overflow-hidden" id="aux-private-wallet">
        <div className="absolute right-0 bottom-0 translate-x-4 translate-y-4 opacity-5 pointer-events-none text-amber-500">
          <Landmark size={150} />
        </div>
        <div className="flex justify-between items-start mb-4">
          <div>
            <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">Caja de Cobro (COP)</p>
            <h3 className="text-3xl font-black font-sans mt-1 text-amber-500">
              ${sessionTotalCOP.toLocaleString("es-CO")}
            </h3>
          </div>
          <div className="bg-slate-950 border border-slate-800 rounded-2xl px-4 py-2 text-center">
            <span className="text-sm font-black text-amber-500">{mySessionScans.length}</span>
            <p className="text-[8px] font-bold text-slate-500 uppercase tracking-widest leading-3 mt-0.5">Tablas</p>
          </div>
        </div>
        <p className="text-xs text-slate-400 border-t border-slate-800/80 pt-3 font-normal leading-relaxed">
          💵 Cobra de inmediato <strong className="text-white">${state.config.pricePerCard} COP</strong> en efectivo a cada persona al entregarle su cartón registrado.
        </p>
      </div>

      {/* Scanned lists */}
      <div className="flex flex-col gap-3" id="my-sales-log">
        <div className="flex justify-between items-end px-1">
          <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest">Tus Ventas Realizadas</h3>
          <span className="text-[10px] font-medium text-slate-500">Lista cronológica</span>
        </div>

        {mySessionScans.length === 0 ? (
          <div className="bg-slate-905 border border-dashed border-slate-800 rounded-2xl p-8 text-center text-slate-500" id="empty-history">
            <p className="text-xs font-semibold">Esperando primeras ventas...</p>
            <p className="text-[10px] text-slate-600 mt-1">Los registros válidos por ti aparecerán en esta área.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2 max-h-[250px] overflow-y-auto pr-1" id="scanned-items-list">
            {mySessionScans.map((item, index) => (
              <div
                key={`${item.number}-${index}`}
                className="bg-slate-900 rounded-2xl p-4 border border-slate-800 flex items-center justify-between shadow-md animate-slide-up"
                id={`scanned-item-${item.number}`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-slate-955 border border-slate-850 flex items-center justify-center font-bold text-amber-500 font-mono text-xs shadow-inner">
                    #{item.number}
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-white">Tabla Confirmada</h4>
                    <span className="text-[10px] text-slate-500 font-medium font-mono">{item.time}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-bold text-amber-500 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-full">
                    +${state.config.pricePerCard}
                  </span>
                  <button
                    onClick={() => handleRemoveScan(item.number)}
                    className="p-2 text-slate-500 hover:text-red-400 rounded-xl hover:bg-slate-800 transition-all cursor-pointer min-h-[36px] min-w-[36px]"
                    title="Anular Registro"
                    id={`unscan-btn-${item.number}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
