use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    AlreadyRegistered = 2,
    NotRegistered = 3,
    InvalidSignature = 4,
    DuplicateReceipt = 5,
    OutOfTimeWindow = 6,
    NotPartyToReceipt = 7,
    InvalidKind = 8,
    MetadataTooLarge = 9,
    Unauthorized = 10,
    BelowThreshold = 11,
    NotEstablished = 12,
    Blocked = 13,
}
