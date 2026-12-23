use nei_core::db::Vault;
use nei_core::model::Actor;
use nei_core::service::calendar;
use tempfile::TempDir;

#[test]
fn calendar_ics_import_is_idempotent_and_exports_valid_vcalendar() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    let ics = "\
BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
BEGIN:VEVENT\r\n\
UID:evt-1@google.com\r\n\
DTSTART:20261224T100000Z\r\n\
DTEND:20261224T110000Z\r\n\
SUMMARY:Team Sync\r\n\
DESCRIPTION:Weekly planning\\nBring notes\r\n\
LOCATION:Meet\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
UID:evt-2@google.com\r\n\
DTSTART;VALUE=DATE:20261225\r\n\
SUMMARY:Holiday\r\n\
END:VEVENT\r\n\
END:VCALENDAR\r\n";

    let first = calendar::import_ics_events(&vault, ics, Some("Personal"), &actor).unwrap();
    assert_eq!(first.parsed, 2);
    assert_eq!(first.created, 2);
    assert_eq!(first.updated, 0);

    let second = calendar::import_ics_events(&vault, ics, Some("Personal"), &actor).unwrap();
    assert_eq!(second.created, 0);
    assert_eq!(second.updated, 0);
    assert_eq!(second.skipped, 2);

    let exported = calendar::export_ics_calendar(&vault).unwrap();
    assert!(exported.contains("BEGIN:VCALENDAR"));
    assert!(exported.contains("SUMMARY:Team Sync"));
    assert!(exported.contains("SUMMARY:Holiday"));
    assert!(exported.contains("END:VCALENDAR"));
}
