import sqlite3
import os
import sys
from google.oauth2 import service_account
from googleapiclient.discovery import build
import json

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CREDENTIALS_FILE = os.path.join(BASE_DIR, "credentials.json")
SPREADSHEET_ID = "1g1dO8gqFYyjpS91fr1wMFOBUe2DjvCmWtF6u12UUh-w"
SHEET_NAME = "DATA FIX"
DB_FILE = os.environ.get(
    "DB_PATH",
    os.path.join(BASE_DIR, "throughput.db")
)

def clean_float(val):
    if not val:
        return 0.0
    val_str = str(val).strip().replace(".", "").replace(",", ".")
    try:
        return float(val_str)
    except ValueError:
        return 0.0

def init_db(conn):
    cursor = conn.cursor()
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS throughput (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        year TEXT NOT NULL,
        unit TEXT NOT NULL,
        e_fcl REAL DEFAULT 0.0,
        e_mty REAL DEFAULT 0.0,
        e_total REAL DEFAULT 0.0,
        i_fcl REAL DEFAULT 0.0,
        i_mty REAL DEFAULT 0.0,
        i_total REAL DEFAULT 0.0,
        ei_fcl REAL DEFAULT 0.0,
        ei_mty REAL DEFAULT 0.0,
        ei_total REAL DEFAULT 0.0,
        category TEXT NOT NULL DEFAULT 'EXPORT',
        UNIQUE(name, year, unit) ON CONFLICT REPLACE
    )
    """)
    conn.commit()

def sync_sheets_to_db():
    print("Connecting to Google Sheets API...")
    scopes = ["https://www.googleapis.com/auth/spreadsheets.readonly"]
    try:
        credentials_json = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON")
        if credentials_json:
            creds = service_account.Credentials.from_service_account_info(
                json.loads(credentials_json),
                scopes=scopes
            )
        else:
            creds = service_account.Credentials.from_service_account_file(
                CREDENTIALS_FILE,
                scopes=scopes
            )
        
        service = build("sheets", "v4", credentials=creds)
    except Exception as e:
        print(f"Error initializing Google Sheets API client: {e}", file=sys.stderr)
        return False

    print(f"Fetching sheet '{SHEET_NAME}' data...")
    try:
        result = service.spreadsheets().values().get(
            spreadsheetId=SPREADSHEET_ID,
            range=SHEET_NAME
        ).execute()
    except Exception as e:
        print(f"Error fetching data from spreadsheet: {e}", file=sys.stderr)
        return False

    values = result.get("values", [])
    if not values:
        print("No data retrieved from sheet.", file=sys.stderr)
        return False

    print(f"Fetched {len(values)} rows. Processing...")
    header = values[0]
    rows = values[1:]

    # Consolidate duplicate Combinations of (Name, Year, Unit) in memory
    consolidated = {}
    
    for r in rows:
        if len(r) < len(header):
            r = r + [""] * (len(header) - len(r))

        name = r[0].strip()
        if not name:
            continue  # Skip rows without name
            
        e_fcl = clean_float(r[1])
        e_mty = clean_float(r[2])
        i_fcl = clean_float(r[4])
        i_mty = clean_float(r[5])
        year = r[10].strip()
        category = r[11].strip()
        unit = r[12].strip().upper()

        if year not in ["2025", "2026"] or unit not in ["TEUS", "BOXES"]:
            continue

        key = (name, year, unit)
        if key not in consolidated:
            consolidated[key] = {
                "e_fcl": 0.0,
                "e_mty": 0.0,
                "i_fcl": 0.0,
                "i_mty": 0.0,
                "category": category
            }
        
        consolidated[key]["e_fcl"] += e_fcl
        consolidated[key]["e_mty"] += e_mty
        consolidated[key]["i_fcl"] += i_fcl
        consolidated[key]["i_mty"] += i_mty
        # If dynamic category matches, keep last, or set EXPORT+IMPORT if both export and import exist
        if consolidated[key]["category"] != category:
            consolidated[key]["category"] = "EXPORT+IMPORT"

    # Connect to SQLite
    if not consolidated:
        print(
        "No valid records found. Existing database is preserved.",
        file=sys.stderr
        )
        return False
        
    print(f"Connecting to database {DB_FILE}...")
    try:
        conn = sqlite3.connect(DB_FILE)
        init_db(conn)
    except Exception as e:
        print(f"Database connection error: {e}", file=sys.stderr)
        return False

    # Insert consolidated rows
    print("Writing records to database...")
    try:
        cursor = conn.cursor()
        
        # Clear existing table data
        cursor.execute("DELETE FROM throughput")
        
        # Prepare batch insert parameters
        insert_data = []
        for (name, year, unit), val in consolidated.items():
            e_fcl = round(val["e_fcl"], 2)
            e_mty = round(val["e_mty"], 2)
            i_fcl = round(val["i_fcl"], 2)
            i_mty = round(val["i_mty"], 2)
            
            # Auto-calculate totals
            e_total = round(e_fcl + e_mty, 2)
            i_total = round(i_fcl + i_mty, 2)
            ei_fcl = round(e_fcl + i_fcl, 2)
            ei_mty = round(e_mty + i_mty, 2)
            ei_total = round(e_total + i_total, 2)
            
            insert_data.append((
                name, year, unit, 
                e_fcl, e_mty, e_total,
                i_fcl, i_mty, i_total,
                ei_fcl, ei_mty, ei_total,
                val["category"]
            ))

        cursor.executemany("""
        INSERT INTO throughput (
            name, year, unit,
            e_fcl, e_mty, e_total,
            i_fcl, i_mty, i_total,
            ei_fcl, ei_mty, ei_total,
            category
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, insert_data)
        
        conn.commit()
        print(f"Successfully loaded {len(insert_data)} consolidated customer records into SQLite.")
        return True
    except Exception as e:
        print(f"Error writing to SQLite table: {e}", file=sys.stderr)
        conn.rollback()
        return False
    finally:
        conn.close()

if __name__ == "__main__":
    success = sync_sheets_to_db()
    if not success:
        sys.exit(1)
