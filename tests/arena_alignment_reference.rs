//! Independent widened arithmetic oracle for the shared core arena policy.
//! This host test does not execute Atto or establish allocator authority.

fn alignment_valid(alignment: i64) -> bool {
    alignment > 0 && (alignment & (alignment - 1)) == 0
}

fn padding(cursor: i64, alignment: i64) -> Option<i64> {
    if cursor < 0 || !alignment_valid(alignment) {
        return None;
    }
    let remainder = cursor & (alignment - 1);
    Some(if remainder == 0 {
        0
    } else {
        alignment - remainder
    })
}

fn end_offset(cursor: i64, count: i64, alignment: i64, limit: i64) -> Option<i64> {
    if count < 0 || limit < 0 || cursor > limit {
        return None;
    }
    let pad = padding(cursor, alignment)?;
    if count == 0 {
        return Some(cursor);
    }
    if pad > limit - cursor {
        return None;
    }
    let aligned = cursor + pad;
    if count > limit - aligned {
        return None;
    }
    Some(aligned + count)
}

fn widened_end_offset(cursor: i64, count: i64, alignment: i64, limit: i64) -> Option<i64> {
    if cursor < 0
        || count < 0
        || limit < 0
        || cursor > limit
        || alignment < 1
        || !(alignment as u64).is_power_of_two()
    {
        return None;
    }
    if count == 0 {
        return Some(cursor);
    }
    let c = i128::from(cursor);
    let a = i128::from(alignment);
    let end = ((c + a - 1) / a) * a + i128::from(count);
    (end <= i128::from(limit)).then(|| i64::try_from(end).unwrap())
}

#[test]
fn every_positive_power_of_two_matches_division_at_signed_boundaries() {
    let mut alignments = vec![i64::MIN, -1, 0, 3, 7, i64::MAX];
    alignments.extend((0..63).map(|shift| 1_i64 << shift));
    let mut state = 0x4fd7_9b63_125e_a845_u64;
    for alignment in alignments {
        let mut cursors = vec![
            i64::MIN,
            -1,
            0,
            1,
            2,
            7,
            8,
            9,
            alignment.saturating_sub(1),
            alignment,
            alignment.saturating_add(1),
            i64::MAX - 1,
            i64::MAX,
        ];
        for _ in 0..64 {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
            cursors.push((state >> 1) as i64);
        }
        for cursor in cursors {
            let expected_padding = if cursor < 0 || !alignment_valid(alignment) {
                None
            } else {
                Some((-i128::from(cursor)).rem_euclid(i128::from(alignment)) as i64)
            };
            assert_eq!(
                padding(cursor, alignment),
                expected_padding,
                "{cursor}/{alignment}"
            );
            for count in [-1, 0, 1, 7, i64::MAX] {
                for limit in [-1, 0, 8, cursor, i64::MAX] {
                    assert_eq!(
                        end_offset(cursor, count, alignment, limit),
                        widened_end_offset(cursor, count, alignment, limit),
                        "{cursor}/{count}/{alignment}/{limit}"
                    );
                }
            }
        }
    }
}
