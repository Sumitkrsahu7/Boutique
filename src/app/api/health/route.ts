import { NextResponse } from "next/server";
import { getDbPool } from "@/database/connection/pool";

export async function GET() {
  try {
    const pool = await getDbPool();
    await pool.request().query("SELECT 1 AS Ok");
    return NextResponse.json(
      { ok: true, status: "healthy", database: "connected" },
      { status: 200 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, status: "degraded", database: "unavailable" },
      { status: 503 },
    );
  }
}
