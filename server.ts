import express from "express";
import path from "path";
import fs from "fs";
import { requestSheetSync } from "./googleSheetsSync";
interface CardState {
  sold: boolean;
  timestamp: string | null;
  seller: string | null;
}

interface BingoState {
  cards: Record<string, CardState>;
  config: {
    totalCards: number;
    pricePerCard: number;
  };
}

const DB_FILE = path.join(process.cwd(), "bingo_database.json");

// Helper to load state
function loadState(): BingoState {
  try {
    if (fs.existsSync(DB_FILE)) {
      const data = fs.readFileSync(DB_FILE, "utf-8");
      return JSON.parse(data);
    }
  } catch (err) {
    console.error("Error loading database file, initializing fresh state", err);
  }

  // Pre-populate with first 500 cards
  const cards: Record<string, CardState> = {};
  for (let i = 1; i <= 500; i++) {
    cards[i] = { sold: false, timestamp: null, seller: null };
  }

  return {
    cards,
    config: {
      totalCards: 500,
      pricePerCard: 300, // 300 Colombian Pesos
      utility: 0,
    },
  };
}

function saveState(state: BingoState) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(state, null, 2), "utf-8");
  } catch (err) {
    console.error("Error saving database file", err);
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Load state on startup
  let state = loadState();

  // API Endpoints
  app.get("/api/state", (req, res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.json(state);
  });

  // Verify role password
  app.post("/api/verify-password", (req, res) => {
    const { role, password } = req.body;
    
    if (!role || !password) {
      return res.status(400).json({ success: false, message: "Rol y contraseña son requeridos" });
    }

    const cleanPass = String(password).trim();
    
    if (role === "auxiliar") {
      const expected = process.env.AUXILIAR_PASSWORD || "auxiliar123";
      if (cleanPass === expected.trim()) {
        return res.json({ success: true });
      }
    } else if (role === "administrador") {
      const expected = process.env.ADMIN_PASSWORD || "admin123";
      if (cleanPass === expected.trim()) {
        return res.json({ success: true });
      }
    }

    return res.status(401).json({ success: false, message: "Contraseña incorrecta" });
  });

  // Scan / Sell a card
  app.post("/api/scan", (req, res) => {
    const { cardNumber, seller } = req.body;
    const cleanNum = String(cardNumber).trim();

    if (!cleanNum) {
      return res.status(400).json({ error: "Número de tabla inválido" });
    }

    // Ensure state has the card
    if (!state.cards[cleanNum]) {
      // If card doesn't exist, we dynamically register or expand the list
      state.cards[cleanNum] = { sold: false, timestamp: null, seller: null };
      // Keep track of our virtual maximum
      const numVal = parseInt(cleanNum, 10);
      if (!isNaN(numVal) && numVal > state.config.totalCards) {
        state.config.totalCards = numVal;
      }
    }

    // Sell card
    state.cards[cleanNum] = {
      sold: true,
      timestamp: new Date().toISOString(),
      seller: seller || "Auxiliar Celular",
    };

    saveState(state);
    res.json({ success: true, state });
  });

  // Unscan / Cancel sale of a card
  app.post("/api/unscan", (req, res) => {
    const { cardNumber } = req.body;
    const cleanNum = String(cardNumber).trim();

    if (!cleanNum || !state.cards[cleanNum]) {
      return res.status(404).json({ error: "Tabla no encontrada" });
    }

    state.cards[cleanNum] = {
      sold: false,
      timestamp: null,
      seller: null,
    };

    saveState(state);
    res.json({ success: true, state });
  });

  // Update overall config (e.g. increase total cards or change price)
  app.post("/api/config", (req, res) => {
    const { totalCards, pricePerCard, utility } = req.body;

    if (typeof totalCards === "number" && totalCards > 0) {
      state.config.totalCards = totalCards;
      
      // Ensure cards are populated up to totalCards
      for (let i = 1; i <= totalCards; i++) {
        if (!state.cards[i]) {
          state.cards[i] = { sold: false, timestamp: null, seller: null };
        }
      }
    }

    if (typeof pricePerCard === "number" && pricePerCard >= 0) {
      state.config.pricePerCard = pricePerCard;
    }
    
    if (typeof utility === "number") {
      state.config.utility = utility;
    }

    saveState(state);
    res.json({ success: true, state });
  });

  // Reset all sales
  app.post("/api/reset", async (req, res) => {
    const { confirm } = req.body;

    if (confirm !== true) {
      return res.status(400).json({ error: "Debe confirmar el reinicio" });
    }

    // Call sheet sync to append the final totals of this game before clearing
    await requestSheetSync(state);

    // Reset keeping cards but marking them unsold
    Object.keys(state.cards).forEach((key) => {
      state.cards[key] = { sold: false, timestamp: null, seller: null };
    });

    saveState(state);
    res.json({ success: true, state });
  });

  // Serve static files / Vite middleware dynamically
  const isProductionAndBuilt = process.env.NODE_ENV === "production" && fs.existsSync(path.join(process.cwd(), "dist", "index.html"));

  if (!isProductionAndBuilt) {
    console.log("Starting server in DEVELOPMENT/VITE mode (either not in prod, or dist/index.html does not exist)");
    const { createServer: createViteServer } = await Function('return import("vite")')();
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);

    // Robust fallback to guarantee index.html is served for navigation requests in dev
    app.get("*", async (req, res, next) => {
      // Skip API requests so they return standard 404s
      if (req.originalUrl.startsWith("/api")) {
        return next();
      }
      try {
        const templatePath = path.join(process.cwd(), "index.html");
        let html = fs.readFileSync(templatePath, "utf-8");
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ "Content-Type": "text/html" }).end(html);
      } catch (e) {
        next(e);
      }
    });
  } else {
    console.log("Starting server in PRODUCTION mode (dist/index.html exists)");
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Bingo Comunitario Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
