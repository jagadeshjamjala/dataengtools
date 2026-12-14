// Two invented files that join on customer_id, with the problems masking must not hide: a duplicate email, NULLs,
// an order for a customer that doesn't exist, and dates whose gaps matter.
export const CUSTOMERS_CSV = `customer_id,full_name,email,phone,birth_date,city,signup_date,notes
C101,John Avery,john.avery@example.org,+1 555-010-2001,1984-03-14,Springfield,2025-11-02,Prefers email
C102,Mary Quinn,mary.q@example.org,+1 555-010-2002,1990-07-01,Riverton,2025-11-05,
C103,Omar Haddad,omar.h@example.org,,1979-12-30,Springfield,2025-12-01,Called about a refund on 2026-01-04
C104,Li Wen,li.wen@example.org,+1 555-010-2004,,Lakeside,2026-01-09,
C105,Ana Costa,mary.q@example.org,+1 555-010-2005,2001-05-22,Riverton,2026-01-15,Shares an email with C102
C106,Peter Lund,peter.lund@example.org,+1 555-010-2006,1968-09-09,Hillcrest,2026-02-02,
`;

export const ORDERS_CSV = `order_id,customer_id,order_date,ship_date,amount,card_number,status
O1,C101,2026-01-03,2026-01-05,120.50,4111 1111 1111 1111,shipped
O2,C101,2026-01-10,2026-01-11,89.99,4111 1111 1111 1111,shipped
O3,C102,2026-01-12,,15.00,5500 0000 0000 0004,pending
O4,C103,2026-01-20,2026-01-27,240.00,4012 8888 8888 1881,shipped
O5,C105,2026-02-01,2026-02-03,99.95,,returned
O6,C999,2026-02-04,2026-02-06,42.10,4111 1111 1111 1111,shipped
O7,,2026-02-07,,10.00,,cancelled
O8,C106,2026-02-10,2026-02-14,1999.00,5500 0000 0000 0004,shipped
`;
