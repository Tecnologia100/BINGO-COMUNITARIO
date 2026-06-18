import React, { useState, useEffect } from "react";
import { User, ShieldAlert, Landmark, Smartphone, BookOpen, ChevronRight, HelpCircle, Lock } from "lucide-react";
import { BingoState } from "./types";
import ScannerTab from "./components/ScannerTab";
import AdminTab from "./components/AdminTab";

export default function App() {
  const [role, setRoleState] = useState<"auxiliar" | "administrador" | null>(() => {
    return (localStorage.getItem("bingo_current_role") as "auxiliar" | "administrador" | null) || null;
  });

  const setRole = (newRole: "auxiliar" | "administrador" | null) => {
    setRoleState(newRole);
    if (newRole) {
      localStorage.setItem("bingo_current_role", newRole);
    } else {
      localStorage.removeItem("bingo_current_role");
    }
  };
  const [sellerName, setSellerName] = useState("");
  const [isNamePrompted, setIsNamePrompted] = useState(false);
  const [isLoadingState, setIsLoadingState] = useState(true);

  // Password Authentication State for roles to avoid losing state on page reloads
  const [isAuthenticated, setIsAuthenticated] = useState<Record<"auxiliar" | "administrador", boolean>>(() => {
    try {
      const saved = localStorage.getItem("bingo_auth_roles");
      if (saved) {
        return JSON.parse(saved);
      }
    } catch (e) {
      console.error(e);
    }
    return { auxiliar: false, administrador: false };
  });

  const [promptingPasswordFor, setPromptingPasswordFor] = useState<"auxiliar" | "administrador" | null>(null);
  const [passwordInput, setPasswordInput] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [isVerifyingPassword, setIsVerifyingPassword] = useState(false);

  const markRoleAuthenticated = (roleType: "auxiliar" | "administrador") => {
    const next = { ...isAuthenticated, [roleType]: true };
    setIsAuthenticated(next);
    try {
      localStorage.setItem("bingo_auth_roles", JSON.stringify(next));
    } catch (e) {
      console.error(e);
    }
  };
  
  // Real-time backend state
  const [bingoState, setBingoState] = useState<BingoState>({
    cards: {},
    config: {
      totalCards: 500,
      pricePerCard: 300,
      utility: 0,
    }
  });

  // Load state from server
  const fetchState = async () => {
    try {
      const res = await fetch(`/api/state?t=${Date.now()}`);
      if (res.ok) {
        const data = await res.json();
        setBingoState(data);
      }
    } catch (err) {
      console.error("Error fetching state from backend:", err);
    } finally {
      setIsLoadingState(false);
    }
  };

  // Poll state every 2 seconds for active sync between multiple devices
  useEffect(() => {
    fetchState();
    const interval = setInterval(() => {
      fetchState();
    }, 2000);

    return () => clearInterval(interval);
  }, []);

  // Post scan
  const handleScan = async (cardNumber: string, seller: string): Promise<boolean> => {
    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cardNumber, seller })
      });
      if (res.ok) {
        const result = await res.json();
        setBingoState(result.state);
        return true;
      }
    } catch (err) {
      console.error("Error submitting scan:", err);
    }
    return false;
  };

  // Post unscan
  const handleUnscan = async (cardNumber: string): Promise<boolean> => {
    try {
      const res = await fetch("/api/unscan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cardNumber })
      });
      if (res.ok) {
        const result = await res.json();
        setBingoState(result.state);
        return true;
      }
    } catch (err) {
      console.error("Error submitting unscan:", err);
    }
    return false;
  };

  // Post config update
  const handleUpdateConfig = async (totalCards: number, pricePerCard: number, utility: number): Promise<boolean> => {
    try {
      const res = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ totalCards, pricePerCard, utility })
      });
      if (res.ok) {
        const result = await res.json();
        setBingoState(result.state);
        return true;
      }
    } catch (err) {
      console.error("Error saving config:", err);
    }
    return false;
  };

  // Post reset all
  const handleReset = async (): Promise<boolean> => {
    try {
      const res = await fetch("/api/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true })
      });
      if (res.ok) {
        const result = await res.json();
        setBingoState(result.state);
        return true;
      }
    } catch (err) {
      console.error("Error resetting states:", err);
    }
    return false;
  };

  // Submit name form for Auxiliar
  const handleStartAuxiliar = (e: React.FormEvent) => {
    e.preventDefault();
    if (sellerName.trim()) {
      setIsNamePrompted(true);
    }
  };

  // Return to role selector and lock
  const handleExitRole = () => {
    if (role) {
      const next = { ...isAuthenticated, [role]: false };
      setIsAuthenticated(next);
      try {
        localStorage.setItem("bingo_auth_roles", JSON.stringify(next));
      } catch (e) {
        console.error(e);
      }
    }
    setRole(null);
    setIsNamePrompted(false);
  };

  // Click on role cards
  const handleRoleClick = (selectedRole: "auxiliar" | "administrador") => {
    if (isAuthenticated[selectedRole]) {
      setRole(selectedRole);
    } else {
      setPromptingPasswordFor(selectedRole);
      setPasswordInput("");
      setPasswordError("");
    }
  };

  // Submit Password verification
  const handleSubmitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput.trim() || !promptingPasswordFor) return;

    setIsVerifyingPassword(true);
    setPasswordError("");

    try {
      const res = await fetch("/api/verify-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: promptingPasswordFor, password: passwordInput })
      });

      if (res.ok) {
        markRoleAuthenticated(promptingPasswordFor);
        setRole(promptingPasswordFor);
        setPromptingPasswordFor(null);
        setPasswordInput("");
      } else {
        const errData = await res.json();
        setPasswordError(errData.message || "Contraseña incorrecta");
      }
    } catch (err) {
      console.error("Error verifying password:", err);
      setPasswordError("Error de comunicación con el servidor");
    } finally {
      setIsVerifyingPassword(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans" id="application-body">
      {/* Upper Navigation Bar */}
      <header className="bg-slate-900/60 backdrop-blur-md border-b border-slate-900 py-5 px-6 sticky top-0 z-40" id="app-nav-header">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="bg-amber-500 text-slate-950 font-black w-10 h-10 rounded-xl flex items-center justify-center text-xl shadow-lg shadow-amber-500/10">
              B
            </div>
            <div>
              <h1 className="text-xl font-black text-amber-500 tracking-tight leading-none">BINGO COMUNITARIO</h1>
              <p className="text-[10px] uppercase font-bold tracking-widest text-slate-400 mt-0.5">Sistema de Gestión &amp; Control</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {role && (
              <button
                onClick={handleExitRole}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border border-slate-700"
                id="exit-role-btn"
              >
                ← Cambiar Rol
              </button>
            )}
            <span className="text-xs bg-slate-900 border border-slate-800 text-slate-400 font-bold px-3 py-1.5 rounded-xl font-mono">
              v1.2
            </span>
          </div>
        </div>
      </header>

      {/* Main Container Area */}
      <main className="flex-grow max-w-6xl w-full mx-auto p-4 sm:p-6 flex flex-col justify-center" id="main-content-window">
        {isLoadingState ? (
          <div className="text-center py-20 flex flex-col items-center gap-3" id="loading-spinner">
            <div className="w-10 h-10 border-4 border-amber-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-semibold text-slate-400">Estableciendo canal de transmisión en vivo...</p>
          </div>
        ) : promptingPasswordFor ? (
          /* Password Verification Prompt Screen */
          <div className="max-w-md mx-auto w-full animate-fade-in" id="password-verification-screen">
            <div className="bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl">
              <div className="text-center mb-6">
                <div className="w-14 h-14 bg-slate-800 text-amber-500 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-inner border border-slate-700">
                  <Lock size={26} className="text-amber-500" />
                </div>
                <h3 className="text-lg font-black text-white">🔒 Acceso Protegido</h3>
                <p className="text-xs text-slate-400 mt-1 max-w-[280px] mx-auto leading-relaxed">
                  Ingresa la contraseña de <strong className="text-amber-500">
                    {promptingPasswordFor === "auxiliar" ? "Auxiliar de Venta" : "Administrador de Caja"}
                  </strong> para continuar.
                </p>
              </div>

              <form onSubmit={handleSubmitPassword} className="flex flex-col gap-4" id="password-form-box">
                <div>
                  <label className="block text-xs font-bold text-slate-400 mb-1.5 uppercase tracking-wider">
                    Contraseña de Acceso
                  </label>
                  <input
                    type="password"
                    required
                    placeholder="Contraseña del sistema"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm font-semibold text-slate-100 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-all font-sans text-center tracking-widest"
                    id="password-input-field"
                    autoFocus
                  />
                </div>

                {passwordError && (
                  <div className="bg-red-500/10 border border-red-500/20 text-red-400 text-xs py-2.5 px-3 rounded-xl flex items-center gap-2 font-medium" id="password-error-alert">
                    <ShieldAlert size={14} className="flex-shrink-0 text-red-500" />
                    <span>{passwordError}</span>
                  </div>
                )}

                <div className="flex gap-2.5 mt-2">
                  <button
                    type="button"
                    onClick={() => setPromptingPasswordFor(null)}
                    className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-all uppercase tracking-wide border border-slate-700"
                    id="cancel-password-btn"
                  >
                    Atrás
                  </button>
                  <button
                    type="submit"
                    disabled={isVerifyingPassword}
                    className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-amber-500/50 text-slate-950 rounded-xl text-xs font-black transition-all uppercase tracking-wide shadow-md shadow-amber-500/10 flex items-center justify-center gap-1.5"
                    id="submit-password-btn"
                  >
                    {isVerifyingPassword ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                        <span>Verificando...</span>
                      </>
                    ) : (
                      <span>Ingresar</span>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : !role ? (
          /* Role Selection Dashboard Screen - Bento Grid cards */
          <div className="max-w-3xl mx-auto w-full animate-fade-in" id="role-selection-screen">
            <div className="text-center mb-10">
              <span className="text-[10px] bg-amber-500/10 text-amber-500 font-bold tracking-widest uppercase px-3 py-1 rounded-full border border-amber-500/20">
                Acceso Administrado
              </span>
              <h2 className="text-3xl sm:text-4xl font-black tracking-tight text-white mt-3 leading-none">Control del Bingo Comunitario</h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-2.5 max-w-md mx-auto leading-relaxed">
                Elige tu rol para iniciar. Registra de forma privada con el móvil o supervisa los ingresos totales y ganadores en la pantalla de caja.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5" id="role-cards-grid">
              {/* Option Left: Auxiliar de Ventas */}
              <button
                onClick={() => handleRoleClick("auxiliar")}
                className="bg-slate-900 rounded-3xl p-7 border border-slate-800 text-left hover:border-amber-500/40 hover:shadow-2xl hover:shadow-amber-500/5 transition-all group flex flex-col justify-between h-72 cursor-pointer outline-none relative overflow-hidden"
                id="select-auxiliar-card"
              >
                <div className="absolute top-0 right-0 p-4 translate-x-3 -translate-y-3 opacity-[0.02] group-hover:scale-110 group-hover:opacity-[0.04] transition-all text-amber-500 pointer-events-none">
                  <Smartphone size={220} />
                </div>
                <div>
                  <div className="w-12 h-12 rounded-2xl bg-slate-800 text-amber-500 flex items-center justify-center mb-5 border border-slate-700 group-hover:bg-amber-500 group-hover:text-slate-950 transition-all shadow-inner">
                    <Smartphone size={22} className="group-hover:rotate-12 transition-transform" />
                  </div>
                  <h3 className="text-lg font-black text-white group-hover:text-amber-500 transition-colors">🧑‍💻 Auxiliar de Venta</h3>
                  <p className="text-xs text-slate-400 mt-2.5 leading-relaxed">
                    Escanéa rápidamente con la cámara del celular los códigos de barra de las tablas impresas al momento de entregarlas a los jugadores.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-500 mt-4 group-hover:gap-2.5 transition-all">
                  Escanear en Pasillo <ChevronRight size={16} />
                </div>
              </button>

              {/* Option Right: Administrador de Caja */}
              <button
                onClick={() => handleRoleClick("administrador")}
                className="bg-slate-900 rounded-3xl p-7 border border-slate-800 text-left hover:border-amber-500/40 hover:shadow-2xl hover:shadow-amber-500/5 transition-all group flex flex-col justify-between h-72 cursor-pointer outline-none relative overflow-hidden"
                id="select-admin-card"
              >
                <div className="absolute top-0 right-0 p-4 translate-x-3 -translate-y-3 opacity-[0.02] group-hover:scale-110 group-hover:opacity-[0.04] transition-all text-amber-500 pointer-events-none">
                  <Landmark size={220} />
                </div>
                <div>
                  <div className="w-12 h-12 rounded-2xl bg-slate-800 text-amber-500 flex items-center justify-center mb-5 border border-slate-700 group-hover:bg-amber-500 group-hover:text-slate-950 transition-all shadow-inner">
                    <Landmark size={22} className="group-hover:scale-105 transition-transform" />
                  </div>
                  <h3 className="text-lg font-black text-white group-hover:text-amber-500 transition-colors">🏦 Administrador de Caja</h3>
                  <p className="text-xs text-slate-400 mt-2.5 leading-relaxed">
                    Controla la recaudación, valida si una tabla ganadora fue legalmente vendida y exporta reportes detallados automáticamente.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-500 mt-4 group-hover:gap-2.5 transition-all">
                  Consola de Ajustes y Control <ChevronRight size={16} />
                </div>
              </button>
            </div>

            {/* Quick Informative Info Block */}
            <div className="bg-slate-900/40 rounded-3xl p-5 border border-slate-900 mt-10" id="selection-footer-info">
              <h4 className="text-xs font-bold text-slate-300 flex items-center gap-1.5 mb-1.5">
                <BookOpen size={14} className="text-amber-500" />
                Regla Comunitaria Importante
              </h4>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                El valor es de **{bingoState.config.pricePerCard} pesos colombianos** por tabla vendida. Su registro en vivo es mandatorio para que cuente en el sorteo. Si canta premio un cartón libre o no escaneado, la victoria quedará invalidada inmediatamente para salvaguardar la seriedad del evento.
              </p>
            </div>
          </div>
        ) : role === "auxiliar" && !isNamePrompted ? (
          /* Auxiliar Name Entrance Box style */
          <div className="max-w-md mx-auto w-full animate-fade-in" id="auxiliar-login-screen">
            <div className="bg-slate-900 rounded-3xl p-6 border border-slate-800 shadow-2xl">
              <div className="text-center mb-6">
                <div className="w-14 h-14 bg-slate-800 text-amber-500 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-inner border border-slate-700">
                  <User size={26} />
                </div>
                <h3 className="text-lg font-black text-white">Identificación de Auxiliar</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Registra un nombre o alias para firmar las ventas en el Google Sheet unificado.
                </p>
              </div>

              <form onSubmit={handleStartAuxiliar} className="flex flex-col gap-4" id="aux-login-form">
                <div>
                  <label className="block text-xs font-bold text-slate-400 mb-1.5 uppercase tracking-wider">
                    Tu Nombre o Alias
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej: Nicolás G."
                    value={sellerName}
                    onChange={(e) => setSellerName(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm font-semibold text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-all font-sans"
                    id="aux-name-input-box"
                  />
                </div>

                <div className="bg-slate-950/50 rounded-xl p-3 border border-slate-800 text-[11px] text-slate-400 leading-relaxed">
                  🔒 El valor recaudado por tus escaneos se consolidará para el cuadre final contigo en la caja al terminar.
                </div>

                <div className="flex gap-2.5 mt-2">
                  <button
                    type="button"
                    onClick={() => setRole(null)}
                    className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-all uppercase tracking-wide border border-slate-700"
                  >
                    Atrás
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-black transition-all uppercase tracking-wide shadow-md shadow-amber-505/10"
                    id="aux-name-submit"
                  >
                    Comenzar Lector
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : role === "auxiliar" ? (
          /* ACTIVE Auxiliar View (ScannerTab) */
          <div className="animate-fade-in" id="auxiliar-view-screen">
            <ScannerTab
              state={bingoState}
              onScan={handleScan}
              onUnscan={handleUnscan}
              sellerName={sellerName}
            />
          </div>
        ) : (
          /* ACTIVE Admin View (AdminTab & Real-time State monitoring) */
          <div className="animate-fade-in" id="admin-view-screen">
            <AdminTab
              state={bingoState}
              onScan={handleScan}
              onUnscan={handleUnscan}
              onUpdateConfig={handleUpdateConfig}
              onReset={handleReset}
              isLoadingState={isLoadingState}
              refreshState={fetchState}
            />
          </div>
        )}
      </main>

      {/* Footer Branding Line */}
      <footer className="py-6 border-t border-slate-900 bg-slate-950" id="shared-footer-box">
        <div className="max-w-6xl mx-auto px-6 text-center text-xs text-slate-500 font-medium">
          <p>© 2026 Bingo Comunitario En Línea. Desarrollado con Estilo Bento Premium.</p>
          <p className="text-[10px] text-slate-600 mt-0.5">Sincronización segura de planillas unificadas mediante Google Drive y Cloud DB.</p>
        </div>
      </footer>
    </div>
  );
}
