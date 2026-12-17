import http.server
import socketserver
import json
import os
import sys
import sqlite3
from urllib.parse import urlparse, parse_qs
from datetime import datetime

PORT = int(os.environ.get("PORT", 8000))

DIRECTORY = os.path.dirname(os.path.abspath(__file__))

DB_FILE = os.environ.get(
    "DB_PATH",
    os.path.join(DIRECTORY, "throughput.db")
)

# Helper to connect to SQLite
def get_db_connection():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    return conn

# Database table initialization
def init_db():
    conn = get_db_connection()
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
    conn.close()
    print("SQLite Database initialized.")

class DashboardHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        # Serve from the script's directory
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def do_GET(self):
        parsed_url = urlparse(self.path)
        path = parsed_url.path

        if path == '/api/data':
            self.handle_get_data(parsed_url)
        elif path == '/api/customers':
            self.handle_get_customers(parsed_url)
        else:
            # Fall back to default file serving
            super().do_GET()

    def do_POST(self):
        parsed_url = urlparse(self.path)
        path = parsed_url.path

        if path == '/api/sync':
            self.handle_post_sync()
        elif path == '/api/customer':
            self.handle_post_customer()
        elif path == '/api/import':
            self.handle_post_import()
        elif path == '/api/customer/delete': # support delete via POST if needed, but DELETE is also handled
            self.handle_delete_customer_post()
        else:
            self.send_error_response(404, "Endpoint not found.")

    def do_PUT(self):
        parsed_url = urlparse(self.path)
        path = parsed_url.path
        if path == '/api/customer':
            self.handle_put_customer()
        else:
            self.send_error_response(404, "Endpoint not found.")

    def do_DELETE(self):
        parsed_url = urlparse(self.path)
        path = parsed_url.path
        if path == '/api/customer':
            self.handle_delete_customer(parsed_url)
        else:
            self.send_error_response(404, "Endpoint not found.")

    # Response Helpers
    def send_json_response(self, data, status_code=200):
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode('utf-8'))

    def send_error_response(self, status_code, message, details=None):
        self.send_json_response({
            "status": "error",
            "message": message,
            "details": details
        }, status_code)

    # API Handler: GET /api/data
    def handle_get_data(self, parsed_url):
        query = parse_qs(parsed_url.query)
        year = query.get('year', ['2026'])[0]
        unit = query.get('unit', ['TEUS'])[0]

        conn = get_db_connection()
        cursor = conn.cursor()
        
        try:
            # 1. KPIs
            cursor.execute("""
                SELECT COALESCE(SUM(e_total), 0), COALESCE(SUM(i_total), 0), COALESCE(SUM(ei_total), 0)
                FROM throughput WHERE year = ? AND unit = ?
            """, (year, unit))
            kpi_row = cursor.fetchone()

            # 2. Composition Donut
            cursor.execute("""
                SELECT COALESCE(SUM(e_fcl), 0), COALESCE(SUM(e_mty), 0), COALESCE(SUM(i_fcl), 0), COALESCE(SUM(i_mty), 0)
                FROM throughput WHERE year = ? AND unit = ?
            """, (year, unit))
            comp_row = cursor.fetchone()

            # 3. Top 10 Total (Export+Import)
            cursor.execute("""
                SELECT name, SUM(ei_total) as val FROM throughput
                WHERE year = ? AND unit = ? AND name != '-' AND name != ''
                GROUP BY name ORDER BY val DESC LIMIT 10
            """, (year, unit))
            top_total = cursor.fetchall()

            # 4. Top 10 Export
            cursor.execute("""
                SELECT name, SUM(e_total) as val FROM throughput
                WHERE year = ? AND unit = ? AND name != '-' AND name != ''
                GROUP BY name ORDER BY val DESC LIMIT 10
            """, (year, unit))
            top_export = cursor.fetchall()

            # 5. Top 10 Import
            cursor.execute("""
                SELECT name, SUM(i_total) as val FROM throughput
                WHERE year = ? AND unit = ? AND name != '-' AND name != ''
                GROUP BY name ORDER BY val DESC LIMIT 10
            """, (year, unit))
            top_import = cursor.fetchall()

            db_mtime = os.path.getmtime(DB_FILE)
            last_updated = datetime.fromtimestamp(db_mtime).strftime("%Y-%m-%d %H:%M:%S")

            response = {
                "last_updated": last_updated,
                "combinations": {
                    f"{year}_{unit}": {
                        "kpis": {
                            "total_export": round(kpi_row[0], 2),
                            "total_import": round(kpi_row[1], 2),
                            "total_export_import": round(kpi_row[2], 2)
                        },
                        "composition": {
                            "export_fcl": round(comp_row[0], 2),
                            "export_mty": round(comp_row[1], 2),
                            "import_fcl": round(comp_row[2], 2),
                            "import_mty": round(comp_row[3], 2)
                        },
                        "top10_export_import": [{"name": r[0], "value": round(r[1], 2)} for r in top_total],
                        "top10_export": [{"name": r[0], "value": round(r[1], 2)} for r in top_export],
                        "top10_import": [{"name": r[0], "value": round(r[1], 2)} for r in top_import]
                    }
                }
            }

            self.send_json_response(response)
        except Exception as e:
            self.send_error_response(500, "Error querying database.", str(e))
        finally:
            conn.close()

    # API Handler: GET /api/customers
    def handle_get_customers(self, parsed_url):
        query = parse_qs(parsed_url.query)
        year = query.get('year', ['2026'])[0]
        unit = query.get('unit', ['TEUS'])[0]
        search = query.get('search', [''])[0].strip()
        sort_field = query.get('sort_field', ['total'])[0]
        sort_dir = query.get('sort_dir', ['desc'])[0]
        page = int(query.get('page', [1])[0])
        limit = int(query.get('limit', [10])[0])
        
        min_export = float(query.get('min_export', [0.0])[0])
        min_import = float(query.get('min_import', [0.0])[0])
        min_total = float(query.get('min_total', [0.0])[0])

        sort_columns = {
            'name': 'name',
            'export': 'e_total',
            'import': 'i_total',
            'total': 'ei_total',
            'e_fcl': 'e_fcl',
            'e_mty': 'e_mty',
            'i_fcl': 'i_fcl',
            'i_mty': 'i_mty'
        }
        col = sort_columns.get(sort_field, 'ei_total')
        order = 'ASC' if sort_dir == 'asc' else 'DESC'
        
        offset = (page - 1) * limit
        search_pattern = f"%{search}%"

        conn = get_db_connection()
        cursor = conn.cursor()

        try:
            # Query count
            cursor.execute("""
                SELECT COUNT(*) FROM throughput
                WHERE year = ? AND unit = ? AND name LIKE ? 
                AND e_total >= ? AND i_total >= ? AND ei_total >= ?
            """, (year, unit, search_pattern, min_export, min_import, min_total))
            total_records = cursor.fetchone()[0]
            
            # Query records
            query_sql = f"""
                SELECT id, name, year, unit, e_fcl, e_mty, e_total, i_fcl, i_mty, i_total, ei_fcl, ei_mty, ei_total
                FROM throughput
                WHERE year = ? AND unit = ? AND name LIKE ? 
                AND e_total >= ? AND i_total >= ? AND ei_total >= ?
                ORDER BY {col} {order}
                LIMIT ? OFFSET ?
            """
            cursor.execute(query_sql, (year, unit, search_pattern, min_export, min_import, min_total, limit, offset))
            rows = cursor.fetchall()

            customers = []
            for r in rows:
                customers.append({
                    "id": r["id"],
                    "name": r["name"],
                    "year": r["year"],
                    "unit": r["unit"],
                    "e_fcl": r["e_fcl"],
                    "e_mty": r["e_mty"],
                    "export": r["e_total"],
                    "i_fcl": r["i_fcl"],
                    "i_mty": r["i_mty"],
                    "import": r["i_total"],
                    "ei_fcl": r["ei_fcl"],
                    "ei_mty": r["ei_mty"],
                    "total": r["ei_total"]
                })

            total_pages = max(1, (total_records + limit - 1) // limit)

            response = {
                "customers": customers,
                "total": total_records,
                "page": page,
                "pages": total_pages
            }
            self.send_json_response(response)
        except Exception as e:
            self.send_error_response(500, "Error querying customers.", str(e))
        finally:
            conn.close()

    # API Handler: POST /api/customer
    def handle_post_customer(self):
        try:
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            body = json.loads(post_data.decode('utf-8'))
            
            name = body.get("name", "").strip()
            year = body.get("year", "").strip()
            unit = body.get("unit", "").strip().upper()
            
            e_fcl = float(body.get("e_fcl", 0.0))
            e_mty = float(body.get("e_mty", 0.0))
            i_fcl = float(body.get("i_fcl", 0.0))
            i_mty = float(body.get("i_mty", 0.0))

            # Input validation
            if not name:
                return self.send_error_response(400, "Name cannot be empty.")
            if year not in ["2025", "2026"]:
                return self.send_error_response(400, "Year must be 2025 or 2026.")
            if unit not in ["TEUS", "BOXES"]:
                return self.send_error_response(400, "Unit must be TEUS or BOXES.")
            if e_fcl < 0 or e_mty < 0 or i_fcl < 0 or i_mty < 0:
                return self.send_error_response(400, "Numeric values cannot be negative.")

            conn = get_db_connection()
            cursor = conn.cursor()

            # Check duplication
            cursor.execute("SELECT id FROM throughput WHERE name = ? AND year = ? AND unit = ?", (name, year, unit))
            existing = cursor.fetchone()
            if existing:
                conn.close()
                return self.send_error_response(400, f"Customer '{name}' already exists for {year} ({unit}). Please edit the existing entry instead.")

            # Calculate totals
            e_total = round(e_fcl + e_mty, 2)
            i_total = round(i_fcl + i_mty, 2)
            ei_fcl = round(e_fcl + i_fcl, 2)
            ei_mty = round(e_mty + i_mty, 2)
            ei_total = round(e_total + i_total, 2)

            cursor.execute("""
                INSERT INTO throughput (
                    name, year, unit,
                    e_fcl, e_mty, e_total,
                    i_fcl, i_mty, i_total,
                    ei_fcl, ei_mty, ei_total
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (name, year, unit, e_fcl, e_mty, e_total, i_fcl, i_mty, i_total, ei_fcl, ei_mty, ei_total))
            
            conn.commit()
            conn.close()

            self.send_json_response({"status": "success", "message": "Customer record created successfully!"})

        except Exception as e:
            self.send_error_response(500, "Failed to create customer.", str(e))

    # API Handler: PUT /api/customer
    def handle_put_customer(self):
        try:
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            body = json.loads(post_data.decode('utf-8'))
            
            record_id = body.get("id")
            name = body.get("name", "").strip()
            year = body.get("year", "").strip()
            unit = body.get("unit", "").strip().upper()
            
            e_fcl = float(body.get("e_fcl", 0.0))
            e_mty = float(body.get("e_mty", 0.0))
            i_fcl = float(body.get("i_fcl", 0.0))
            i_mty = float(body.get("i_mty", 0.0))

            if not record_id:
                return self.send_error_response(400, "Missing record ID.")
            if not name:
                return self.send_error_response(400, "Name cannot be empty.")
            if year not in ["2025", "2026"]:
                return self.send_error_response(400, "Year must be 2025 or 2026.")
            if unit not in ["TEUS", "BOXES"]:
                return self.send_error_response(400, "Unit must be TEUS or BOXES.")
            if e_fcl < 0 or e_mty < 0 or i_fcl < 0 or i_mty < 0:
                return self.send_error_response(400, "Numeric values cannot be negative.")

            conn = get_db_connection()
            cursor = conn.cursor()

            # Check conflict with other rows
            cursor.execute("SELECT id FROM throughput WHERE name = ? AND year = ? AND unit = ? AND id != ?", (name, year, unit, record_id))
            conflict = cursor.fetchone()
            if conflict:
                conn.close()
                return self.send_error_response(400, f"Another entry for customer '{name}' already exists for {year} ({unit}).")

            # Calculate totals
            e_total = round(e_fcl + e_mty, 2)
            i_total = round(i_fcl + i_mty, 2)
            ei_fcl = round(e_fcl + i_fcl, 2)
            ei_mty = round(e_mty + i_mty, 2)
            ei_total = round(e_total + i_total, 2)

            cursor.execute("""
                UPDATE throughput SET
                    name = ?, year = ?, unit = ?,
                    e_fcl = ?, e_mty = ?, e_total = ?,
                    i_fcl = ?, i_mty = ?, i_total = ?,
                    ei_fcl = ?, ei_mty = ?, ei_total = ?
                WHERE id = ?
            """, (name, year, unit, e_fcl, e_mty, e_total, i_fcl, i_mty, i_total, ei_fcl, ei_mty, ei_total, record_id))
            
            conn.commit()
            conn.close()

            self.send_json_response({"status": "success", "message": "Customer record updated successfully!"})

        except Exception as e:
            self.send_error_response(500, "Failed to update customer.", str(e))

    # API Handler: DELETE /api/customer
    def handle_delete_customer(self, parsed_url):
        query = parse_qs(parsed_url.query)
        record_id = query.get('id', [None])[0]

        if not record_id:
            return self.send_error_response(400, "Missing record ID.")

        conn = get_db_connection()
        cursor = conn.cursor()

        try:
            cursor.execute("DELETE FROM throughput WHERE id = ?", (record_id,))
            conn.commit()
            conn.close()
            self.send_json_response({"status": "success", "message": "Customer record deleted successfully!"})
        except Exception as e:
            self.send_error_response(500, "Failed to delete customer.", str(e))

    def handle_delete_customer_post(self):
        try:
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            body = json.loads(post_data.decode('utf-8'))
            record_id = body.get("id")

            if not record_id:
                return self.send_error_response(400, "Missing record ID.")

            conn = get_db_connection()
            cursor = conn.cursor()
            cursor.execute("DELETE FROM throughput WHERE id = ?", (record_id,))
            conn.commit()
            conn.close()
            self.send_json_response({"status": "success", "message": "Customer record deleted successfully!"})
        except Exception as e:
            self.send_error_response(500, "Failed to delete customer.", str(e))

    # API Handler: POST /api/import
    def handle_post_import(self):
        try:
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            body = json.loads(post_data.decode('utf-8')) # expecting list of customers
            
            if not isinstance(body, list):
                return self.send_error_response(400, "Expected a JSON list of customer objects.")

            conn = get_db_connection()
            cursor = conn.cursor()
            
            imported_count = 0
            
            for item in body:
                name = item.get("name", "").strip()
                year = str(item.get("year", "")).strip()
                unit = item.get("unit", "").strip().upper()
                
                e_fcl = float(item.get("e_fcl", 0.0))
                e_mty = float(item.get("e_mty", 0.0))
                i_fcl = float(item.get("i_fcl", 0.0))
                i_mty = float(item.get("i_mty", 0.0))

                if not name or year not in ["2025", "2026"] or unit not in ["TEUS", "BOXES"] or e_fcl < 0 or e_mty < 0 or i_fcl < 0 or i_mty < 0:
                    continue # Skip invalid rows

                e_total = round(e_fcl + e_mty, 2)
                i_total = round(i_fcl + i_mty, 2)
                ei_fcl = round(e_fcl + i_fcl, 2)
                ei_mty = round(e_mty + i_mty, 2)
                ei_total = round(e_total + i_total, 2)

                # Upsert consolidated record (insert or replace)
                cursor.execute("""
                    INSERT OR REPLACE INTO throughput (
                        name, year, unit,
                        e_fcl, e_mty, e_total,
                        i_fcl, i_mty, i_total,
                        ei_fcl, ei_mty, ei_total
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (name, year, unit, e_fcl, e_mty, e_total, i_fcl, i_mty, i_total, ei_fcl, ei_mty, ei_total))
                imported_count += 1

            conn.commit()
            conn.close()

            self.send_json_response({
                "status": "success", 
                "message": f"Bulk import complete. Processed {imported_count} records."
            })

        except Exception as e:
            self.send_error_response(500, "Failed to import data.", str(e))

    # API Handler: POST /api/sync
    def handle_post_sync(self):
        try:
            print("Google Sheet Sync triggered from dashboard...")
            # Import sync routine from sync_data module dynamically
            sys.path.append(DIRECTORY)
            import sync_data
            
            success = sync_data.sync_sheets_to_db()
            
            if success:
                self.send_json_response({
                    "status": "success",
                    "message": "Data successfully synchronized from Google Sheets!"
                })
            else:
                self.send_error_response(500, "Google Sheets synchronization failed. Inspect logs for details.")
        except Exception as e:
            self.send_error_response(500, "Error during Google Sheets sync.", str(e))

def main():
    # Make sure we run in the directory of the server.py script
    os.chdir(DIRECTORY)
    init_db()
    
    socketserver.TCPServer.allow_reuse_address = True
    
    with socketserver.TCPServer(("", PORT), DashboardHandler) as httpd:
        print(f"Dashboard server running at http://localhost:{PORT}")
        print("Press Ctrl+C to stop.")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nStopping server...")

if __name__ == '__main__':
    main()
