import asyncio

import pytest
from fastapi import HTTPException

import main


class FakeSupabase:
    def __init__(self):
        self.updates = []
        self.inserts = []

    def table(self, name):
        return FakeTable(self, name)


class FakeTable:
    def __init__(self, client, name):
        self.client = client
        self.name = name
        self.payload = None

    def update(self, payload):
        self.payload = payload
        return self

    def insert(self, payload):
        self.client.inserts.append((self.name, payload))
        return self

    def eq(self, _column, _value):
        return self

    def execute(self):
        self.client.updates.append((self.name, self.payload))
        return type("Response", (), {"data": []})()


def test_secretary_profile_editor_requires_active_secretary(monkeypatch):
    monkeypatch.setattr(
        main,
        "_account_by_auth_user",
        lambda _user_id: {"role": "Cashier", "is_active": True},
    )

    with pytest.raises(HTTPException) as exc_info:
        main._require_secretary_membership_editor({"id": "staff-user"})

    assert exc_info.value.status_code == 403


def test_active_secretary_can_edit_profile(monkeypatch):
    account = {"role": "Secretary", "is_active": True}
    monkeypatch.setattr(main, "_account_by_auth_user", lambda _user_id: account)

    assert main._require_secretary_membership_editor({"id": "staff-user"}) == account


def test_secretary_profile_changes_reuse_profile_validation():
    assert main._normalize_secretary_profile_changes(
        {"first_name": "  Maria ", "contact_number": "+63 912 345 6789"}
    ) == {
        "first_name": "Maria",
        "contact_number": "+63 912 345 6789",
    }


def test_secretary_cannot_directly_edit_net_take_home_pay():
    with pytest.raises(HTTPException) as exc_info:
        main._normalize_secretary_profile_changes({"salary": "25000"})

    assert exc_info.value.status_code == 403
    assert "Bookkeeper approval" in exc_info.value.detail


def test_secretary_cannot_edit_membership_calculations():
    with pytest.raises(HTTPException) as exc_info:
        main._normalize_secretary_profile_changes({"number_of_shares": "10"})

    assert exc_info.value.status_code == 400
    assert "not editable" in exc_info.value.detail


def test_secretary_profile_updates_reject_non_scalar_values():
    with pytest.raises(HTTPException) as exc_info:
        main._normalize_secretary_profile_changes({"first_name": ["Not", "a", "name"]})

    assert exc_info.value.status_code == 400
    assert "text or numeric" in exc_info.value.detail


def test_member_uuid_also_resolves_personal_data_sheet_by_membership_id(monkeypatch):
    member = {"id": "member-uuid", "membership_id": "TTMPC-123"}
    pds = {"membership_number_id": "TTMPC-123"}
    pds_refs = []
    monkeypatch.setattr(main, "resolve_member_by_ref", lambda _ref: member)

    def resolve_pds(ref):
        pds_refs.append(ref)
        return pds if ref == "TTMPC-123" else None

    monkeypatch.setattr(main, "resolve_personal_data_sheet_by_ref", resolve_pds)

    assert main._resolve_secretary_membership_record("member-uuid") == (member, pds)
    assert pds_refs == ["member-uuid", "TTMPC-123"]


def test_secretary_profile_values_fall_back_to_application_and_member():
    values = main._secretary_profile_values(
        {"first_name": "", "surname": None},
        {"date_of_birth": "1980-03-04", "contact_number": "09123456789"},
        {"first_name": "Maria", "middle_initial": "A", "last_name": "Santos"},
    )

    assert values["first_name"] == "Maria"
    assert values["middle_name"] == "A"
    assert values["surname"] == "Santos"
    assert values["date_of_birth"] == "1980-03-04"
    assert values["contact_number"] == "09123456789"


def test_secretary_name_edit_updates_pds_and_member_record(monkeypatch):
    member = {
        "id": "member-uuid",
        "membership_id": "TTMPC-123",
        "first_name": "Maria",
        "middle_initial": "A",
        "last_name": "Santos",
        "member_status": "active",
    }
    pds = {
        "membership_number_id": "TTMPC-123",
        "first_name": "Maria",
        "middle_name": "Ann",
        "surname": "Santos",
    }
    fake_supabase = FakeSupabase()
    monkeypatch.setattr(main, "supabase", fake_supabase)
    monkeypatch.setattr(main, "_require_secretary_membership_editor", lambda _user: {})
    monkeypatch.setattr(main, "resolve_member_by_ref", lambda _ref: member)
    monkeypatch.setattr(main, "resolve_personal_data_sheet_by_ref", lambda _ref: pds)
    monkeypatch.setattr(main, "_secretary_latest_application", lambda _membership_id: None)
    monkeypatch.setattr(main, "_pc_audit", lambda *_args, **_kwargs: None)

    result = asyncio.run(
        main.update_secretary_membership_record_profile(
            "member-uuid",
            main.SecretaryProfileUpdateRequest(
                changes={"first_name": "Mariah", "contact_number": "09123456789"}
            ),
            {"id": "secretary-user"},
        )
    )

    assert fake_supabase.updates == [
        ("member", {"first_name": "Mariah"}),
        ("personal_data_sheet", {"first_name": "Mariah", "contact_number": "09123456789"}),
    ]
    assert result["data"]["name"] == "Mariah Ann Santos"


def test_secretary_edit_creates_pds_when_missing(monkeypatch):
    member = {
        "id": "member-uuid",
        "membership_id": "TTMPC-456",
        "first_name": "Jordan",
        "middle_initial": "",
        "last_name": "Lee",
        "member_status": "active",
    }
    fake_supabase = FakeSupabase()
    monkeypatch.setattr(main, "supabase", fake_supabase)
    monkeypatch.setattr(main, "_require_secretary_membership_editor", lambda _user: {})
    monkeypatch.setattr(main, "resolve_member_by_ref", lambda _ref: member)
    monkeypatch.setattr(main, "resolve_personal_data_sheet_by_ref", lambda _ref: None)
    monkeypatch.setattr(
        main,
        "_secretary_latest_application",
        lambda _membership_id: {"contact_number": "09000000000"},
    )
    monkeypatch.setattr(main, "_pc_audit", lambda *_args, **_kwargs: None)

    result = asyncio.run(
        main.update_secretary_membership_record_profile(
            "member-uuid",
            main.SecretaryProfileUpdateRequest(changes={"contact_number": "09123456789"}),
            {"id": "secretary-user"},
        )
    )

    assert len(fake_supabase.inserts) == 1
    table, rows = fake_supabase.inserts[0]
    assert table == "personal_data_sheet"
    assert rows[0]["membership_number_id"] == "TTMPC-456"
    assert rows[0]["contact_number"] == "09123456789"
    assert result["data"]["profile"]["contact_number"] == "09123456789"
