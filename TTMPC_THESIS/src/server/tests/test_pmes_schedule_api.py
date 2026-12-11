import asyncio
import json
from datetime import date

import pytest
from fastapi import HTTPException

import main


class FakeResponse:
    def __init__(self, data):
        self.data = data


class FakeQuery:
    def __init__(self, client, table_name):
        self.client = client
        self.table_name = table_name
        self.pending_upsert = None
        self.in_filter = None
        self.range_start = 0
        self.range_end = None

    def select(self, _columns):
        return self

    def eq(self, _column, _value):
        return self

    def in_(self, column, values):
        self.in_filter = (column, values)
        return self

    def limit(self, _count):
        return self

    def range(self, start, end):
        self.range_start = start
        self.range_end = end
        return self

    def upsert(self, payload, on_conflict):
        assert on_conflict == "singleton"
        self.pending_upsert = payload
        self.client.upsert_count += 1
        return self

    def execute(self):
        if self.client.fail or self.table_name in self.client.fail_tables:
            raise RuntimeError("database unavailable")
        if self.table_name == "pmes_schedule" and self.pending_upsert is not None:
            self.client.schedule = dict(self.pending_upsert)
        if self.table_name == "pmes_schedule":
            rows = [self.client.schedule] if self.client.schedule else []
        elif self.table_name == "member_applications":
            rows = list(self.client.applicants)
        elif self.table_name == "attendance_logs":
            rows = list(self.client.attendance)
        else:
            raise AssertionError(f"Unexpected table: {self.table_name}")

        if self.in_filter:
            column, values = self.in_filter
            rows = [row for row in rows if row.get(column) in values]
        if self.range_end is not None:
            rows = rows[self.range_start : self.range_end + 1]
        return FakeResponse(rows)


class FakeSupabase:
    def __init__(
        self,
        schedule=None,
        applicants=None,
        attendance=None,
        fail=False,
        fail_tables=None,
    ):
        self.schedule = schedule
        self.applicants = applicants or []
        self.attendance = attendance or []
        self.fail = fail
        self.fail_tables = set(fail_tables or ())
        self.table_calls = []
        self.upsert_count = 0

    def table(self, name):
        self.table_calls.append(name)
        return FakeQuery(self, name)


class FakeEmailResponse:
    def __enter__(self):
        return self

    def __exit__(self, _exc_type, _exc_value, _traceback):
        return False

    def read(self):
        return b'{"id":"test-email-id"}'


@pytest.fixture
def bod_user(monkeypatch):
    monkeypatch.setattr(main, "_resolve_staff_role", lambda _user_id, _email: "bod")
    return {"id": "bod-auth-id", "email": "bod@example.test"}


def test_pmes_schedule_get_returns_null_when_not_configured(monkeypatch, bod_user):
    monkeypatch.setattr(main, "supabase", FakeSupabase())

    result = main.get_bod_pmes_schedule(bod_user)

    assert result == {"schedule": None}


def test_pmes_schedule_update_stores_normalized_values_and_verified_actor(
    monkeypatch, bod_user
):
    client = FakeSupabase()
    monkeypatch.setattr(main, "supabase", client)
    payload = main.PmesScheduleUpdateRequest(
        schedule_date=date(2027, 3, 10),
        start_time="09:30",
        venue="  TTMPC Hall  ",
        details="  PMES session  ",
    )

    result = main.save_bod_pmes_schedule(payload, bod_user)

    assert result["schedule"]["singleton"] is True
    assert result["schedule"]["schedule_date"] == "2027-03-10"
    assert result["schedule"]["start_time"] == "09:30:00"
    assert result["schedule"]["venue"] == "TTMPC Hall"
    assert result["schedule"]["details"] == "PMES session"
    assert result["schedule"]["updated_by"] == "bod-auth-id"
    assert result["notifications"]["status"] == "no_eligible_applicants"


def test_pmes_schedule_endpoint_rejects_non_bod(monkeypatch):
    monkeypatch.setattr(main, "_resolve_staff_role", lambda _user_id, _email: "bookkeeper")
    monkeypatch.setattr(main, "supabase", FakeSupabase())

    with pytest.raises(HTTPException) as exc_info:
        main.get_bod_pmes_schedule({"id": "bookkeeper-id", "email": "bookkeeper@example.test"})

    assert exc_info.value.status_code == 403


def test_secretary_can_read_but_not_write_shared_schedule(monkeypatch):
    client = FakeSupabase(
        schedule={
            "singleton": True,
            "schedule_date": "2027-03-10",
            "start_time": "09:30:00",
            "venue": "TTMPC Hall",
            "details": None,
        }
    )
    monkeypatch.setattr(main, "_resolve_staff_role", lambda _user_id, _email: "secretary")
    monkeypatch.setattr(main, "supabase", client)
    secretary = {"id": "secretary-id", "email": "secretary@example.test"}

    result = main.get_bod_pmes_schedule(secretary)
    assert result["schedule"]["venue"] == "TTMPC Hall"

    with pytest.raises(HTTPException) as exc_info:
        main.save_bod_pmes_schedule(
            main.PmesScheduleUpdateRequest(
                schedule_date=date(2027, 3, 10),
                start_time="09:30",
                venue="TTMPC Hall",
            ),
            secretary,
        )

    assert exc_info.value.status_code == 403


def test_pmes_schedule_update_rejects_past_date(monkeypatch):
    monkeypatch.setattr(main, "_cooperative_today", lambda: date(2027, 3, 11))

    with pytest.raises(ValueError, match="cannot be in the past"):
        main.PmesScheduleUpdateRequest(
            schedule_date=date(2027, 3, 10),
            start_time="09:30",
            venue="TTMPC Hall",
        )


def test_pmes_schedule_update_rejects_blank_venue():
    with pytest.raises(ValueError, match="Venue is required"):
        main.PmesScheduleUpdateRequest(
            schedule_date=date(2027, 3, 10),
            start_time="09:30",
            venue="   ",
        )


def test_pmes_schedule_database_errors_are_reported(monkeypatch, bod_user):
    monkeypatch.setattr(main, "supabase", FakeSupabase(fail=True))

    with pytest.raises(HTTPException) as exc_info:
        main.get_bod_pmes_schedule(bod_user)

    assert exc_info.value.status_code == 503
    assert "migration is applied" in exc_info.value.detail


def test_training_invitation_uses_saved_schedule_and_escapes_content(monkeypatch):
    schedule = {
        "schedule_date": "2027-03-10",
        "start_time": "09:30:00",
        "venue": "TTMPC <Hall>",
        "details": "Bring ID & application form.",
    }
    monkeypatch.setattr(main, "supabase", FakeSupabase(schedule=schedule))
    monkeypatch.setattr(main, "load_dotenv", lambda *_args, **_kwargs: None)
    monkeypatch.setenv("RESEND_API_KEY", "test-resend-key")
    sent_requests = []

    def fake_urlopen(request, timeout):
        assert timeout == 12
        sent_requests.append(json.loads(request.data.decode("utf-8")))
        return FakeEmailResponse()

    monkeypatch.setattr(main.urlrequest, "urlopen", fake_urlopen)

    result = asyncio.run(
        main.send_status_email(
            main.StatusEmailRequest(
                to_email="member@example.test",
                member_name="Test Member",
                status="Training",
                remarks="Please bring <ID> & documents.",
                application_id="APP-123",
            )
        )
    )

    assert result["sent"] is True
    assert len(sent_requests) == 1
    email_html = sent_requests[0]["html"]
    assert "Wednesday, March 10, 2027" in email_html
    assert "9:30 AM" in email_html
    assert "TTMPC &lt;Hall&gt;" in email_html
    assert "Bring ID &amp; application form." in email_html
    assert "Please bring &lt;ID&gt; &amp; documents." in email_html


def test_training_invitation_fails_when_no_schedule_is_configured(monkeypatch):
    monkeypatch.setattr(main, "supabase", FakeSupabase())
    monkeypatch.setattr(main, "load_dotenv", lambda *_args, **_kwargs: None)
    monkeypatch.setenv("RESEND_API_KEY", "test-resend-key")

    def unexpected_urlopen(*_args, **_kwargs):
        pytest.fail("Email must not be sent without a configured PMES schedule.")

    monkeypatch.setattr(main.urlrequest, "urlopen", unexpected_urlopen)

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(
            main.send_status_email(
                main.StatusEmailRequest(
                    to_email="member@example.test",
                    member_name="Test Member",
                    status="Training",
                )
            )
        )

    assert exc_info.value.status_code == 409
    assert "No PMES schedule is configured" in exc_info.value.detail


def test_schedule_change_notifies_only_incomplete_training_applicants_and_reports_failures(
    monkeypatch, bod_user
):
    current_schedule = {
        "singleton": True,
        "schedule_date": "2027-03-10",
        "start_time": "09:30:00",
        "venue": "Old Hall",
        "details": None,
    }
    applicants = [
        {
            "application_id": "APP-1",
            "first_name": "Ari",
            "middle_name": None,
            "surname": "Able",
            "email": "ari@example.test",
            "application_status": "Training",
        },
        {
            "application_id": "APP-2",
            "first_name": "Bea",
            "middle_name": None,
            "surname": "Baker",
            "email": "bea@example.test",
            "application_status": "training",
        },
        {
            "application_id": "APP-3",
            "first_name": "Cal",
            "middle_name": None,
            "surname": "Cole",
            "email": "",
            "application_status": "1st Training",
        },
        {
            "application_id": "APP-4",
            "first_name": "Dee",
            "middle_name": None,
            "surname": "Dale",
            "email": "dee@example.test",
            "application_status": "1st_training",
        },
        {
            "application_id": "APP-5",
            "first_name": "Eli",
            "middle_name": None,
            "surname": "Evan",
            "email": "eli@example.test",
            "application_status": "training 1",
        },
    ]
    attendance = [
        {"application_id": "APP-4", "status": None, "attendance_status": "Present"},
        {"application_id": "APP-5", "status": " present ", "attendance_status": "Absent"},
    ]
    client = FakeSupabase(
        schedule=current_schedule,
        applicants=applicants,
        attendance=attendance,
    )
    monkeypatch.setattr(main, "supabase", client)
    monkeypatch.setattr(main, "load_dotenv", lambda *_args, **_kwargs: None)
    monkeypatch.setenv("RESEND_API_KEY", "test-resend-key")
    sent_requests = []

    def fake_urlopen(request, timeout):
        assert timeout == 12
        email_payload = json.loads(request.data.decode("utf-8"))
        sent_requests.append(email_payload)
        if email_payload["to"] == ["bea@example.test"]:
            from urllib.error import HTTPError

            raise HTTPError(request.full_url, 429, "rate limited", None, None)
        return FakeEmailResponse()

    monkeypatch.setattr(main.urlrequest, "urlopen", fake_urlopen)
    payload = main.PmesScheduleUpdateRequest(
        schedule_date=date(2027, 3, 17),
        start_time="10:15",
        venue="New Hall",
        details="Bring a notebook.",
    )

    result = main.save_bod_pmes_schedule(payload, bod_user)
    report = result["notifications"]

    assert result["schedule"]["schedule_date"] == "2027-03-17"
    assert report["status"] == "partial"
    assert report["training_applicants"] == 5
    assert report["skipped_present"] == 2
    assert report["eligible"] == 3
    assert report["sent"] == 1
    assert report["failed"] == 2
    assert {failure["application_id"] for failure in report["failures"]} == {"APP-2", "APP-3"}
    assert [email["to"][0] for email in sent_requests] == [
        "ari@example.test",
        "bea@example.test",
    ]
    assert "Wednesday, March 17, 2027" in sent_requests[0]["html"]
    assert "New Hall" in sent_requests[0]["html"]


def test_unchanged_schedule_does_not_repeat_notifications(monkeypatch, bod_user):
    client = FakeSupabase(
        schedule={
            "singleton": True,
            "schedule_date": "2027-03-10",
            "start_time": "09:30:00",
            "venue": "TTMPC Hall",
            "details": "Bring ID",
        },
        applicants=[
            {
                "application_id": "APP-1",
                "first_name": "Ari",
                "surname": "Able",
                "email": "ari@example.test",
                "application_status": "Training",
            }
        ],
    )
    monkeypatch.setattr(main, "supabase", client)
    payload = main.PmesScheduleUpdateRequest(
        schedule_date=date(2027, 3, 10),
        start_time="09:30",
        venue="TTMPC Hall",
        details="Bring ID",
    )

    result = main.save_bod_pmes_schedule(payload, bod_user)

    assert result["notifications"]["status"] == "unchanged"
    assert client.upsert_count == 0
    assert "member_applications" not in client.table_calls


def test_training_lookup_failure_does_not_save_changed_schedule(monkeypatch, bod_user):
    current_schedule = {
        "singleton": True,
        "schedule_date": "2027-03-10",
        "start_time": "09:30:00",
        "venue": "Old Hall",
        "details": None,
    }
    client = FakeSupabase(
        schedule=current_schedule,
        fail_tables={"member_applications"},
    )
    monkeypatch.setattr(main, "supabase", client)
    payload = main.PmesScheduleUpdateRequest(
        schedule_date=date(2027, 3, 17),
        start_time="10:15",
        venue="New Hall",
    )

    with pytest.raises(HTTPException) as exc_info:
        main.save_bod_pmes_schedule(payload, bod_user)

    assert exc_info.value.status_code == 503
    assert "schedule was not changed" in exc_info.value.detail
    assert client.upsert_count == 0
    assert client.schedule["schedule_date"] == "2027-03-10"
