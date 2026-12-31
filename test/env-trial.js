// The product's real defaults: client list, contracts and invoices switched off (as on a fresh install).
// Import this FIRST in a test of the default product, before ./helpers.js or any src module. ./env.js turns the
// switches on for the older tests only where they are unset; an empty value here keeps them unset.
process.env.FEATURE_CLIENT_LIST = '';
process.env.FEATURE_CONTRACTS = '';
process.env.FEATURE_INVOICES = '';
