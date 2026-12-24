//! Wake-on-LAN.

use std::net::IpAddr;

use tokio::net::UdpSocket;

use crate::NetworkDiagnosticError;

/// Six times 0xFF, then the address of the network card sixteen times.
fn magic_packet(mac: &str) -> Option<[u8; 102]> {
    let digits: Vec<u8> = mac
        .chars()
        .filter(|character| !matches!(character, ':' | '-' | '.' | ' '))
        .map(|character| {
            character
                .to_digit(16)
                .and_then(|digit| u8::try_from(digit).ok())
        })
        .collect::<Option<_>>()?;
    if digits.len() != 12 {
        return None;
    }
    let mut packet = [0xFF; 102];
    for (index, byte) in packet[6..].iter_mut().enumerate() {
        let at = index % 6 * 2;
        *byte = digits[at] << 4 | digits[at + 1];
    }
    Some(packet)
}

/// Sends the packet to `address`, which is usually a broadcast address. There
/// is no answer to wait for.
pub async fn wake(mac: &str, address: IpAddr, port: u16) -> Result<(), NetworkDiagnosticError> {
    let packet = magic_packet(mac).ok_or(NetworkDiagnosticError::InvalidMac)?;
    let any: IpAddr = if address.is_ipv4() {
        [0, 0, 0, 0].into()
    } else {
        [0_u16; 8].into()
    };
    let send = async {
        let socket = UdpSocket::bind((any, 0)).await?;
        socket.set_broadcast(true)?;
        // Some cards miss one packet while they sleep.
        for _ in 0..3 {
            socket.send_to(&packet, (address, port)).await?;
        }
        Ok::<_, std::io::Error>(())
    };
    send.await.map_err(NetworkDiagnosticError::Send)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_way_to_write_an_address_gives_the_same_packet() {
        let packet = magic_packet("00:1A:2b:3C:4d:5E").unwrap();
        assert_eq!(packet[..6], [0xFF; 6]);
        assert_eq!(packet[6..12], [0x00, 0x1A, 0x2B, 0x3C, 0x4D, 0x5E]);
        assert_eq!(packet[96..], packet[6..12]);
        for text in ["00-1a-2b-3c-4d-5e", "001a.2b3c.4d5e", "001A2B3C4D5E"] {
            assert_eq!(magic_packet(text), Some(packet));
        }
        for text in [
            "",
            "00:1A:2B:3C:4D",
            "00:1A:2B:3C:4D:5G",
            "00:1A:2B:3C:4D:5E:6F",
        ] {
            assert_eq!(magic_packet(text), None, "{text}");
        }
    }

    #[tokio::test]
    async fn the_packet_arrives() {
        let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = socket.local_addr().unwrap().port();
        wake("001A2B3C4D5E", [127, 0, 0, 1].into(), port)
            .await
            .unwrap();
        let mut buffer = [0; 200];
        assert_eq!(socket.recv(&mut buffer).await.unwrap(), 102);
    }
}
