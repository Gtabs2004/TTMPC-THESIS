import pytest
from fastapi import HTTPException

import main


@pytest.mark.parametrize(
    "field_key",
    [
        "first_name",
        "surname",
        "date_of_birth",
        "gender",
        "citizenship",
        "blood_type",
        "permanent_address",
        "father_name",
        "mother_name",
    ],
)
def test_member_profile_change_request_rejects_protected_fields(monkeypatch, field_key):
    monkeypatch.setattr(main, "supabase", object())
    monkeypatch.setattr(
        main,
        "_override_account",
        lambda _user: {"member_id": "member-id", "membership_id": "membership-id"},
    )
    payload = main.ProfileChangeCreate(
        changes=[main.ProfileChangeItem(field_key=field_key, new_value="Changed value")]
    )

    with pytest.raises(HTTPException) as exc_info:
        main.create_profile_change_requests(payload, {"id": "member-user-id"})

    assert exc_info.value.status_code == 400
    assert "protected" in exc_info.value.detail
