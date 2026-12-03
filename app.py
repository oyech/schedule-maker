import json
import os
from datetime import datetime
from flask import Flask, render_template, request, jsonify, send_file, redirect

from d1_client import CloudflareD1Client, D1Error
from schedule_generator import (
    generate_schedule_grid,
    export_schedule_to_excel,
    DEFAULT_SCHEDULE_DATA,
    MONTH_NAMES_ID
)

app = Flask(__name__)
app.config['SECRET_KEY'] = 'tar-engineering-schedule-tool'
d1 = CloudflareD1Client()


def _d1_unconfigured_response():
    return jsonify(
        success=False,
        configured=False,
        error="Cloudflare D1 belum dikonfigurasi (CLOUDFLARE_API_TOKEN belum diisi)."
    ), 503


def _load_staff_from_d1():
    rows = d1.execute("SELECT config_json FROM staff_config WHERE id = 1")
    if not rows:
        return None
    return json.loads(rows[0]["config_json"])


def _save_staff_to_d1(staff_data):
    d1.execute(
        """
        INSERT INTO staff_config (id, config_json, updated_at)
        VALUES (1, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
          config_json = excluded.config_json,
          updated_at = datetime('now')
        """,
        [json.dumps(staff_data, ensure_ascii=False)]
    )


def _load_realisasi_from_d1(year, month):
    rows = d1.execute(
        "SELECT overrides_json, rolling_logs_json FROM realisasi_months WHERE year = ? AND month = ?",
        [year, month]
    )
    if not rows:
        return {"overrides": {}, "rollingLogs": []}
    return {
        "overrides": json.loads(rows[0].get("overrides_json") or "{}"),
        "rollingLogs": json.loads(rows[0].get("rolling_logs_json") or "[]")
    }


def _save_realisasi_to_d1(year, month, overrides, rolling_logs):
    d1.execute(
        """
        INSERT INTO realisasi_months (year, month, overrides_json, rolling_logs_json, updated_at)
        VALUES (?, ?, ?, ?, datetime('now'))
        ON CONFLICT(year, month) DO UPDATE SET
          overrides_json = excluded.overrides_json,
          rolling_logs_json = excluded.rolling_logs_json,
          updated_at = datetime('now')
        """,
        [
            year,
            month,
            json.dumps(overrides, ensure_ascii=False),
            json.dumps(rolling_logs, ensure_ascii=False)
        ]
    )


# ---------------------------------------------------------
# Web Page Navigation Routes
# ---------------------------------------------------------

@app.route('/')
def index():
    """Root redirects directly to the main Schedule page."""
    return redirect('/schedule')


@app.route('/schedule')
def schedule_page():
    """Main Engineering 24-Hour Shift Schedule page."""
    return render_template('schedule.html')


@app.route('/schedule-greatday')
def schedule_greatday_page():
    """Schedule GreatDay HRIS format page."""
    return render_template('schedule_greatday.html')


@app.route('/realisasi')
def realisasi_page():
    """Realisasi Schedule page for tracking leave, swaps, and mid-month rolling."""
    return render_template('realisasi.html')


# ---------------------------------------------------------
# Schedule API Routes
# ---------------------------------------------------------

@app.get('/api/schedule/defaults')
def api_schedule_defaults():
    """Returns default staff members and shift patterns."""
    return jsonify(
        success=True,
        default_data=DEFAULT_SCHEDULE_DATA,
        month_names=MONTH_NAMES_ID
    )


@app.post('/api/schedule/generate')
def api_schedule_generate():
    """
    Generates monthly schedule grid with rolling shift support.
    Supports format='standard' or format='greatday'.
    """
    data = request.get_json(silent=True) or {}
    now = datetime.now()
    year = int(data.get('year', now.year))
    month = int(data.get('month', now.month))
    shift_rotation_step = int(data.get('shift_rotation_step', 0))
    format_type = data.get('format', 'standard')
    staff_data = data.get('staff_data')

    grid = generate_schedule_grid(
        year=year,
        month=month,
        staff_data=staff_data,
        shift_rotation_step=shift_rotation_step,
        format=format_type
    )

    return jsonify(success=True, data=grid)


@app.post('/api/schedule/export-excel')
def api_schedule_export_excel():
    """
    Generates and downloads the Excel schedule spreadsheet matching user's template.
    """
    data = request.get_json(silent=True) or {}
    schedule_data = data.get('schedule_data')

    if not schedule_data:
        now = datetime.now()
        schedule_data = generate_schedule_grid(year=now.year, month=now.month)

    stream = export_schedule_to_excel(schedule_data)

    month_name = schedule_data.get('month_name', 'BULAN')
    year = schedule_data.get('year', 2026)
    is_greatday = (schedule_data.get('format') == 'greatday') or any(
        any('Shift' in str(v) for v in p.get('schedule', []))
        for g in schedule_data.get('groups', []) for p in g.get('rows', [])
    )
    is_realisasi = bool(schedule_data.get('is_realisasi'))
    if is_realisasi and is_greatday:
        prefix = "Realisasi_GreatDay"
    elif is_realisasi:
        prefix = "Realisasi_Jadwal_Engineering"
    elif is_greatday:
        prefix = "Jadwal_Kerja_GreatDay"
    else:
        prefix = "Jadwal_Kerja_Engineering"

    return send_file(
        stream,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name=f"{prefix}_{month_name}_{year}.xlsx"
    )


# ---------------------------------------------------------
# Cloudflare D1 Persistence API Routes
# ---------------------------------------------------------

@app.get('/api/db/status')
def api_db_status():
    """Returns Cloudflare D1 configuration and connectivity status."""
    if not d1.is_configured:
        return jsonify(
            success=True,
            configured=False,
            connected=False,
            account_id=d1.account_id,
            database_id=d1.database_id
        )
    try:
        d1.execute("SELECT 1 AS ok")
        return jsonify(
            success=True,
            configured=True,
            connected=True,
            account_id=d1.account_id,
            database_id=d1.database_id
        )
    except D1Error as exc:
        return jsonify(
            success=False,
            configured=True,
            connected=False,
            account_id=d1.account_id,
            database_id=d1.database_id,
            error=str(exc)
        ), 502


@app.route('/api/db/staff', methods=['GET', 'PUT', 'DELETE'])
def api_db_staff():
    """Reads, updates, or resets staff_config in Cloudflare D1."""
    if not d1.is_configured:
        return _d1_unconfigured_response()

    try:
        if request.method == 'GET':
            saved = _load_staff_from_d1()
            if saved is None:
                return jsonify(success=True, staff_data=DEFAULT_SCHEDULE_DATA, is_default=True)
            return jsonify(success=True, staff_data=saved, is_default=False)

        if request.method == 'PUT':
            payload = request.get_json(silent=True) or {}
            staff_data = payload.get('staff_data')
            if not isinstance(staff_data, dict):
                return jsonify(success=False, error="Payload 'staff_data' harus berupa object."), 400
            _save_staff_to_d1(staff_data)
            return jsonify(success=True)

        d1.execute("DELETE FROM staff_config WHERE id = 1")
        return jsonify(success=True)
    except D1Error as exc:
        return jsonify(success=False, error=str(exc)), 502


@app.route('/api/db/realisasi/<int:year>/<int:month>', methods=['GET', 'PUT', 'DELETE'])
def api_db_realisasi(year, month):
    """Reads, updates, or deletes monthly realisasi data in Cloudflare D1."""
    if not d1.is_configured:
        return _d1_unconfigured_response()

    try:
        if request.method == 'GET':
            store = _load_realisasi_from_d1(year, month)
            return jsonify(success=True, **store)

        if request.method == 'PUT':
            payload = request.get_json(silent=True) or {}
            overrides = payload.get('overrides') or {}
            rolling_logs = payload.get('rollingLogs') or []
            if not isinstance(overrides, dict) or not isinstance(rolling_logs, list):
                return jsonify(success=False, error="Format overrides/rollingLogs tidak valid."), 400
            _save_realisasi_to_d1(year, month, overrides, rolling_logs)
            return jsonify(success=True)

        d1.execute("DELETE FROM realisasi_months WHERE year = ? AND month = ?", [year, month])
        return jsonify(success=True)
    except D1Error as exc:
        return jsonify(success=False, error=str(exc)), 502


@app.get('/api/db/backup')
def api_db_backup():
    """Exports staff_config and all realisasi_months from Cloudflare D1."""
    if not d1.is_configured:
        return _d1_unconfigured_response()

    try:
        staff_data = _load_staff_from_d1() or DEFAULT_SCHEDULE_DATA
        rows = d1.execute(
            "SELECT year, month, overrides_json, rolling_logs_json FROM realisasi_months ORDER BY year, month"
        )
        realisasi = {}
        for row in rows:
            key = f"tar_realisasi_v1_{row['year']}_{row['month']}"
            realisasi[key] = {
                "overrides": json.loads(row.get("overrides_json") or "{}"),
                "rollingLogs": json.loads(row.get("rolling_logs_json") or "[]")
            }
        return jsonify(
            success=True,
            exportedAt=datetime.utcnow().isoformat() + "Z",
            app="ShiftMaster-TAR",
            staffConfig=staff_data,
            realisasi=realisasi
        )
    except D1Error as exc:
        return jsonify(success=False, error=str(exc)), 502


@app.post('/api/db/restore')
def api_db_restore():
    """Restores staffConfig and realisasi_months into Cloudflare D1."""
    if not d1.is_configured:
        return _d1_unconfigured_response()

    payload = request.get_json(silent=True) or {}
    try:
        if isinstance(payload.get('staffConfig'), dict):
            _save_staff_to_d1(payload['staffConfig'])

        realisasi = payload.get('realisasi')
        if isinstance(realisasi, dict):
            prefix = "tar_realisasi_v1_"
            for key, val in realisasi.items():
                if not isinstance(key, str) or not key.startswith(prefix) or not isinstance(val, dict):
                    continue
                parts = key[len(prefix):].split("_")
                if len(parts) != 2:
                    continue
                try:
                    yr = int(parts[0])
                    mo = int(parts[1])
                except ValueError:
                    continue
                _save_realisasi_to_d1(
                    yr,
                    mo,
                    val.get("overrides") or {},
                    val.get("rollingLogs") or []
                )
        return jsonify(success=True)
    except D1Error as exc:
        return jsonify(success=False, error=str(exc)), 502


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5006))
    app.run(host='0.0.0.0', port=port, debug=True)
